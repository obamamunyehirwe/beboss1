/*
 * BeBoss QNX Neutrino edge-agent.
 *
 * Demonstrates named-channel IPC, nonblocking pulse heartbeats, a
 * CLOCK_MONOTONIC watchdog timer, and receipt telemetry acknowledgements.
 */
#include <errno.h>
#include <stdint.h>
#include <stddef.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <unistd.h>

#include <sys/iofunc.h>
#include <sys/iomsg.h>
#include <sys/dispatch.h>
#include <sys/neutrino.h>
#include <sys/procmgr.h>

#include "protocol.h"

#define BEBOSS_WATCHDOG_PERIOD_SECONDS 1
#define BEBOSS_HEARTBEAT_TIMEOUT_MS 3000u

typedef union {
    struct _pulse pulse;
    beboss_edge_request_t request;
} beboss_edge_received_t;

static uint64_t monotonic_milliseconds(void)
{
    struct timespec now;
    if (clock_gettime(CLOCK_MONOTONIC, &now) != 0) {
        return 0;
    }
    return ((uint64_t)now.tv_sec * 1000u) + ((uint64_t)now.tv_nsec / 1000000u);
}

static uint32_t fnv1a32(const unsigned char *bytes, size_t length)
{
    uint32_t hash = 2166136261u;
    size_t index;
    for (index = 0; index < length; ++index) {
        hash ^= bytes[index];
        hash *= 16777619u;
    }
    return hash;
}

static void make_reply(const beboss_edge_request_t *request,
                       beboss_edge_reply_t *reply)
{
    memset(reply, 0, sizeof(*reply));
    reply->version = BEBOSS_EDGE_PROTOCOL_VERSION;
    reply->sequence = request->sequence;

    if (request->type != BEBOSS_EDGE_MSG_TYPE ||
        request->version != BEBOSS_EDGE_PROTOCOL_VERSION) {
        reply->status = EPROTO;
        (void)snprintf(reply->payload, sizeof(reply->payload),
                       "Unsupported BeBoss edge protocol");
        reply->payload_length = (uint32_t)strlen(reply->payload);
        return;
    }

    if (request->payload_length > BEBOSS_EDGE_PAYLOAD_BYTES) {
        reply->status = EMSGSIZE;
        (void)snprintf(reply->payload, sizeof(reply->payload),
                       "Payload exceeds the edge protocol limit");
        reply->payload_length = (uint32_t)strlen(reply->payload);
        return;
    }

    switch (request->opcode) {
    case BEBOSS_EDGE_OP_HEALTH:
        reply->status = EOK;
        (void)snprintf(reply->payload, sizeof(reply->payload),
                       "{\"service\":\"beboss/edge_agent\",\"status\":\"ready\",\"os\":\"QNX Neutrino\",\"protocol\":2}");
        reply->payload_length = (uint32_t)strlen(reply->payload);
        break;

    case BEBOSS_EDGE_OP_ECHO:
        reply->status = EOK;
        reply->payload_length = request->payload_length;
        if (reply->payload_length > 0) {
            memcpy(reply->payload, request->payload, reply->payload_length);
        }
        break;

    case BEBOSS_EDGE_OP_RECEIPT:
        reply->status = EOK;
        (void)snprintf(reply->payload, sizeof(reply->payload),
                       "{\"accepted\":true,\"kind\":\"escpos\",\"bytes\":%u,\"fnv1a32\":\"%08x\"}",
                       request->payload_length,
                       fnv1a32(request->payload, request->payload_length));
        reply->payload_length = (uint32_t)strlen(reply->payload);
        (void)printf("POS_RECEIPT_ACCEPTED sequence=%u bytes=%u checksum=%08x\n",
                     request->sequence,
                     request->payload_length,
                     fnv1a32(request->payload, request->payload_length));
        (void)fflush(stdout);
        break;

    default:
        reply->status = ENOSYS;
        (void)snprintf(reply->payload, sizeof(reply->payload),
                       "Unsupported BeBoss edge operation");
        reply->payload_length = (uint32_t)strlen(reply->payload);
        break;
    }
}

static int start_watchdog_timer(int channel_id, timer_t *timer_id,
                                int *pulse_connection)
{
    struct sigevent event;
    struct itimerspec interval;

    *pulse_connection = ConnectAttach(0, 0, channel_id, _NTO_SIDE_CHANNEL, 0);
    if (*pulse_connection == -1) {
        perror("BeBoss QNX edge agent: ConnectAttach for watchdog");
        return -1;
    }

    SIGEV_PULSE_INIT(&event, *pulse_connection, 10,
                     BEBOSS_PULSE_WATCHDOG_TICK, 0);

    if (timer_create(CLOCK_MONOTONIC, &event, timer_id) == -1) {
        perror("BeBoss QNX edge agent: timer_create");
        (void)ConnectDetach(*pulse_connection);
        *pulse_connection = -1;
        return -1;
    }

    memset(&interval, 0, sizeof(interval));
    interval.it_value.tv_sec = BEBOSS_WATCHDOG_PERIOD_SECONDS;
    interval.it_interval.tv_sec = BEBOSS_WATCHDOG_PERIOD_SECONDS;
    if (timer_settime(*timer_id, 0, &interval, NULL) == -1) {
        perror("BeBoss QNX edge agent: timer_settime");
        (void)timer_delete(*timer_id);
        (void)ConnectDetach(*pulse_connection);
        *pulse_connection = -1;
        return -1;
    }
    return 0;
}

int main(void)
{
    unsigned domain = (geteuid() == 0) ? PROCMGR_ADN_ROOT : PROCMGR_ADN_NONROOT;
    name_attach_t *attachment;
    timer_t watchdog_timer;
    int watchdog_connection = -1;
    int timer_ready = 0;
    uint64_t last_client_heartbeat = 0;
    uint32_t heartbeat_count = 0;
    uint32_t watchdog_ticks = 0;
    int client_seen = 0;
    int watchdog_stale = 0;

    if (procmgr_ability(0,
            domain | PROCMGR_AOP_ALLOW | PROCMGR_AID_PUBLIC_CHANNEL,
            PROCMGR_AID_EOL) != EOK) {
        perror("BeBoss QNX edge agent: public-channel ability");
        return EXIT_FAILURE;
    }

    attachment = name_attach(NULL, BEBOSS_QNX_SERVICE_NAME, 0);
    if (attachment == NULL) {
        perror("BeBoss QNX edge agent: name_attach");
        return EXIT_FAILURE;
    }

    if (start_watchdog_timer(attachment->chid, &watchdog_timer,
                             &watchdog_connection) == 0) {
        timer_ready = 1;
    }

    (void)printf("READY service=%s chid=%d pid=%ld watchdog=%s\n",
                 BEBOSS_QNX_SERVICE_NAME,
                 attachment->chid,
                 (long)getpid(),
                 timer_ready ? "CLOCK_MONOTONIC/1s" : "unavailable");
    (void)fflush(stdout);

    for (;;) {
        beboss_edge_received_t received;
        beboss_edge_reply_t reply;
        int receive_id;

        memset(&received, 0, sizeof(received));
        receive_id = MsgReceive(attachment->chid, &received,
                                sizeof(received), NULL);

        if (receive_id == -1) {
            if (errno == EINTR) {
                continue;
            }
            perror("BeBoss QNX edge agent: MsgReceive");
            break;
        }

        if (receive_id == 0) {
            if (received.pulse.code == _PULSE_CODE_DISCONNECT) {
                (void)ConnectDetach(received.pulse.scoid);
            } else if (received.pulse.code == BEBOSS_PULSE_WATCHDOG_TICK) {
                uint64_t now = monotonic_milliseconds();
                ++watchdog_ticks;
                if (client_seen && now >= last_client_heartbeat &&
                    (now - last_client_heartbeat) > BEBOSS_HEARTBEAT_TIMEOUT_MS &&
                    !watchdog_stale) {
                    watchdog_stale = 1;
                    (void)printf("WATCHDOG timeout=client-heartbeat age_ms=%llu ticks=%u\n",
                                 (unsigned long long)(now - last_client_heartbeat),
                                 watchdog_ticks);
                    (void)fflush(stdout);
                }
            } else if (received.pulse.code == BEBOSS_PULSE_CLIENT_HEARTBEAT) {
                uint64_t now = monotonic_milliseconds();
                last_client_heartbeat = now;
                client_seen = 1;
                ++heartbeat_count;
                if (watchdog_stale) {
                    (void)puts("WATCHDOG recovered=client-heartbeat");
                    watchdog_stale = 0;
                }
                (void)printf("HEARTBEAT received=%u client_sequence=%d\n",
                             heartbeat_count, received.pulse.value.sival_int);
                (void)fflush(stdout);
            }
            continue;
        }

        if (received.request.type == _IO_CONNECT) {
            if (MsgReply(receive_id, EOK, NULL, 0) == -1) {
                perror("BeBoss QNX edge agent: connection reply");
            }
            continue;
        }

        if (received.request.type <= _IO_MAX) {
            if (MsgError(receive_id, ENOSYS) == -1) {
                perror("BeBoss QNX edge agent: unsupported system message");
            }
            continue;
        }

        make_reply(&received.request, &reply);
        if (MsgReply(receive_id, EOK, &reply,
                     (int)(offsetof(beboss_edge_reply_t, payload) + reply.payload_length)) == -1) {
            perror("BeBoss QNX edge agent: MsgReply");
        }
    }

    if (timer_ready) {
        (void)timer_delete(watchdog_timer);
    }
    if (watchdog_connection != -1) {
        (void)ConnectDetach(watchdog_connection);
    }
    (void)name_detach(attachment, 0);
    return EXIT_FAILURE;
}
