/*
 * BeBoss QNX POS resource manager.
 *
 * Exposes /dev/beboss/pos0 using POSIX open/read/write. Receipt writes are
 * forwarded to the Neutrino edge-agent with MsgSend; reads return the most
 * recent acknowledgement as JSON.
 */
#include <errno.h>
#include <fcntl.h>
#include <pthread.h>
#include <stdint.h>
#include <stddef.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <unistd.h>

#include <sys/dispatch.h>
#include <sys/iofunc.h>
#include <sys/neutrino.h>
#include <sys/procmgr.h>
#include <sys/resmgr.h>

#include "protocol.h"

#define BEBOSS_POS_DEVICE_PATH "/dev/beboss/pos0"
#define BEBOSS_POS_MAX_WRITE BEBOSS_EDGE_PAYLOAD_BYTES
#define BEBOSS_POS_STATUS_BYTES 1024u

static pthread_mutex_t g_status_lock = PTHREAD_MUTEX_INITIALIZER;
static char g_last_status[BEBOSS_POS_STATUS_BYTES] =
    "{\"status\":\"ready\",\"device\":\"/dev/beboss/pos0\",\"lastReceipt\":null}\n";
static uint32_t g_receipt_sequence = 0;
static int g_edge_connection = -1;

static int connect_edge_agent(void)
{
    unsigned attempt;
    for (attempt = 0; attempt < 40u; ++attempt) {
        int connection = name_open(BEBOSS_QNX_SERVICE_NAME, 0);
        if (connection != -1) {
            return connection;
        }
        (void)usleep(250000);
    }
    errno = ETIMEDOUT;
    return -1;
}

static int beboss_pos_write(resmgr_context_t *ctp, io_write_t *msg,
                            iofunc_ocb_t *ocb)
{
    unsigned char payload[BEBOSS_POS_MAX_WRITE];
    beboss_edge_request_t request;
    beboss_edge_reply_t reply;
    size_t nbytes;
    size_t data_offset;
    ssize_t received;

    {
        int verify_status = iofunc_write_verify(ctp, msg, ocb, NULL);
        if (verify_status != EOK) return verify_status;
    }

    if ((msg->i.xtype & _IO_XTYPE_MASK) != _IO_XTYPE_NONE) {
        return ENOSYS;
    }

    nbytes = _IO_WRITE_GET_NBYTES(msg);
    if ((size_t)ctp->info.srcmsglen < (size_t)ctp->offset + sizeof(io_write_t) ||
        nbytes > (size_t)ctp->info.srcmsglen - (size_t)ctp->offset - sizeof(io_write_t)) {
        return EBADMSG;
    }
    if (nbytes == 0u) {
        _IO_SET_WRITE_NBYTES(ctp, 0);
        return EOK;
    }
    if (nbytes > sizeof(payload)) {
        return EMSGSIZE;
    }
    if (g_edge_connection == -1) {
        return ENXIO;
    }

    data_offset = sizeof(msg->i);
    received = resmgr_msgget(ctp, payload, nbytes, data_offset);
    if (received == -1) {
        return errno;
    }
    if ((size_t)received != nbytes) {
        return EIO;
    }

    memset(&request, 0, sizeof(request));
    memset(&reply, 0, sizeof(reply));
    request.type = BEBOSS_EDGE_MSG_TYPE;
    request.version = BEBOSS_EDGE_PROTOCOL_VERSION;
    request.opcode = BEBOSS_EDGE_OP_RECEIPT;
    request.payload_length = (uint32_t)nbytes;
    pthread_mutex_lock(&g_status_lock);
    request.sequence = ++g_receipt_sequence;
    pthread_mutex_unlock(&g_status_lock);
    memcpy(request.payload, payload, nbytes);

    if (MsgSend(g_edge_connection, &request,
                (int)(offsetof(beboss_edge_request_t, payload) + request.payload_length),
                &reply, sizeof(reply)) == -1) {
        return errno;
    }
    if (reply.version != BEBOSS_EDGE_PROTOCOL_VERSION ||
        reply.sequence != request.sequence || reply.status != EOK) {
        return EIO;
    }

    pthread_mutex_lock(&g_status_lock);
    (void)snprintf(g_last_status, sizeof(g_last_status),
                   "{\"status\":\"accepted\",\"device\":\"/dev/beboss/pos0\","
                   "\"sequence\":%u,\"receiptBytes\":%u,\"agentReply\":\"%.*s\"}\n",
                   request.sequence, request.payload_length,
                   (int)reply.payload_length, reply.payload);
    pthread_mutex_unlock(&g_status_lock);

    ocb->attr->flags |= IOFUNC_ATTR_MTIME | IOFUNC_ATTR_DIRTY_TIME;
    ocb->offset += (off_t)nbytes;
    _IO_SET_WRITE_NBYTES(ctp, nbytes);
    (void)printf("POS_RES MGR write=accepted sequence=%u bytes=%u\n",
                 request.sequence, request.payload_length);
    (void)fflush(stdout);
    return EOK;
}

static int beboss_pos_read(resmgr_context_t *ctp, io_read_t *msg,
                           iofunc_ocb_t *ocb)
{
    char snapshot[BEBOSS_POS_STATUS_BYTES];
    size_t length;
    size_t requested;
    size_t count;
    ssize_t written;

    {
        int verify_status = iofunc_read_verify(ctp, msg, ocb, NULL);
        if (verify_status != EOK) return verify_status;
    }
    if ((msg->i.xtype & _IO_XTYPE_MASK) != _IO_XTYPE_NONE) {
        return ENOSYS;
    }

    pthread_mutex_lock(&g_status_lock);
    (void)snprintf(snapshot, sizeof(snapshot), "%s", g_last_status);
    pthread_mutex_unlock(&g_status_lock);

    length = strlen(snapshot);
    if (ocb->offset < 0 || (uint64_t)ocb->offset >= length) {
        _IO_SET_READ_NBYTES(ctp, 0);
        return EOK;
    }

    requested = _IO_READ_GET_NBYTES(msg);
    count = length - (size_t)ocb->offset;
    if (count > requested) {
        count = requested;
    }

    written = resmgr_msgwrite(ctp, snapshot + ocb->offset, count, 0);
    if (written == -1) {
        return errno;
    }
    if ((size_t)written != count) {
        return EIO;
    }

    ocb->offset += (off_t)count;
    _IO_SET_READ_NBYTES(ctp, count);
    return EOK;
}

int main(void)
{
    unsigned domain = (geteuid() == 0) ? PROCMGR_ADN_ROOT : PROCMGR_ADN_NONROOT;
    dispatch_t *dpp;
    dispatch_context_t *ctp;
    int channel_id;
    resmgr_attr_t resmgr_attr;
    resmgr_connect_funcs_t connect_funcs;
    resmgr_io_funcs_t io_funcs;
    iofunc_attr_t device_attr;

    if (mkdir("/dev/beboss", 0755) == -1 && errno != EEXIST) {
        perror("BeBoss POS resource manager: mkdir /dev/beboss");
        return EXIT_FAILURE;
    }

    if (procmgr_ability(0,
            domain | PROCMGR_AOP_ALLOW | PROCMGR_AID_PUBLIC_CHANNEL,
            PROCMGR_AID_EOL) != EOK) {
        perror("BeBoss POS resource manager: public-channel ability");
        return EXIT_FAILURE;
    }

    g_edge_connection = connect_edge_agent();
    if (g_edge_connection == -1) {
        perror("BeBoss POS resource manager: connect to edge agent");
        return EXIT_FAILURE;
    }

    channel_id = ChannelCreate(_NTO_CHF_UNBLOCK | _NTO_CHF_DISCONNECT);
    if (channel_id == -1) {
        perror("BeBoss POS resource manager: ChannelCreate");
        (void)name_close(g_edge_connection);
        return EXIT_FAILURE;
    }

    dpp = dispatch_create_channel(channel_id, DISPATCH_FLAG_NOLOCK);
    if (dpp == NULL) {
        perror("BeBoss POS resource manager: dispatch_create_channel");
        (void)ChannelDestroy(channel_id);
        (void)name_close(g_edge_connection);
        return EXIT_FAILURE;
    }

    memset(&resmgr_attr, 0, sizeof(resmgr_attr));
    resmgr_attr.nparts_max = 1;
    resmgr_attr.msg_max_size = sizeof(io_write_t) + BEBOSS_POS_MAX_WRITE;

    iofunc_func_init(_RESMGR_CONNECT_NFUNCS, &connect_funcs,
                     _RESMGR_IO_NFUNCS, &io_funcs);
    io_funcs.read = beboss_pos_read;
    io_funcs.write = beboss_pos_write;
    iofunc_attr_init(&device_attr, S_IFNAM | 0660, NULL, NULL);

    if (resmgr_attach(dpp, &resmgr_attr, BEBOSS_POS_DEVICE_PATH,
                      _FTYPE_ANY, 0, &connect_funcs, &io_funcs,
                      &device_attr) == -1) {
        perror("BeBoss POS resource manager: resmgr_attach");
        (void)name_close(g_edge_connection);
        return EXIT_FAILURE;
    }

    ctp = dispatch_context_alloc(dpp);
    if (ctp == NULL) {
        perror("BeBoss POS resource manager: dispatch_context_alloc");
        (void)name_close(g_edge_connection);
        return EXIT_FAILURE;
    }

    (void)printf("READY resource_manager=%s ipc=%s\n",
                 BEBOSS_POS_DEVICE_PATH, BEBOSS_QNX_SERVICE_NAME);
    (void)fflush(stdout);

    for (;;) {
        ctp = dispatch_block(ctp);
        if (ctp == NULL) {
            perror("BeBoss POS resource manager: dispatch_block");
            break;
        }
        if (dispatch_handler(ctp) == -1) {
            perror("BeBoss POS resource manager: dispatch_handler");
            break;
        }
    }

    (void)name_close(g_edge_connection);
    return EXIT_FAILURE;
}
