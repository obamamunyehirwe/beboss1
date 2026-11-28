/*
 * BeBoss QNX Neutrino IPC smoke-test client.
 *
 * Verifies health and echo MsgSend/MsgReply calls and sends nonblocking
 * MsgSendPulse heartbeats to the edge-agent watchdog.
 */
#include <errno.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

#include <sys/iofunc.h>
#include <sys/dispatch.h>
#include <sys/neutrino.h>

#include "protocol.h"

static int send_request(int connection, uint16_t opcode, uint32_t sequence,
                        const void *payload, uint32_t payload_length)
{
    beboss_edge_request_t request;
    beboss_edge_reply_t reply;
    int result;

    if (payload_length > BEBOSS_EDGE_PAYLOAD_BYTES) {
        (void)fprintf(stderr, "IPC request is larger than the protocol payload limit.\n");
        return EXIT_FAILURE;
    }

    memset(&request, 0, sizeof(request));
    memset(&reply, 0, sizeof(reply));
    request.type = BEBOSS_EDGE_MSG_TYPE;
    request.version = BEBOSS_EDGE_PROTOCOL_VERSION;
    request.opcode = opcode;
    request.sequence = sequence;
    request.payload_length = payload_length;
    if (payload != NULL && payload_length > 0) {
        memcpy(request.payload, payload, payload_length);
    }

    result = MsgSend(connection, &request, sizeof(request), &reply, sizeof(reply));
    if (result == -1) {
        perror("BeBoss QNX IPC smoke test: MsgSend");
        return EXIT_FAILURE;
    }

    if (reply.version != BEBOSS_EDGE_PROTOCOL_VERSION ||
        reply.sequence != sequence || reply.status != EOK ||
        reply.payload_length > BEBOSS_EDGE_PAYLOAD_BYTES) {
        (void)fprintf(stderr,
                      "Invalid reply: version=%u status=%u sequence=%u\n",
                      reply.version, reply.status, reply.sequence);
        return EXIT_FAILURE;
    }

    (void)printf("PASS ipc opcode=%u sequence=%u response=%.*s\n",
                 opcode, sequence, (int)reply.payload_length, reply.payload);
    return EXIT_SUCCESS;
}

int main(void)
{
    int connection = name_open(BEBOSS_QNX_SERVICE_NAME, 0);
    int result = EXIT_SUCCESS;
    int index;

    if (connection == -1) {
        perror("BeBoss QNX IPC smoke test: name_open");
        (void)fprintf(stderr, "Start beboss-qnx-edge-agent before this client.\n");
        return EXIT_FAILURE;
    }

    if (send_request(connection, BEBOSS_EDGE_OP_HEALTH, 1u, NULL, 0u) != EXIT_SUCCESS) {
        result = EXIT_FAILURE;
    }

    for (index = 1; result == EXIT_SUCCESS && index <= 5; ++index) {
        if (MsgSendPulse(connection, 10, BEBOSS_PULSE_CLIENT_HEARTBEAT,
                         (long)index) == -1) {
            perror("BeBoss QNX IPC smoke test: MsgSendPulse heartbeat");
            result = EXIT_FAILURE;
            break;
        }
        (void)printf("PASS heartbeat_pulse sequence=%d\n", index);
        (void)fflush(stdout);
        (void)usleep(500000);
    }

    if (result == EXIT_SUCCESS) {
        static const char echo_text[] = "BeBoss Neutrino IPC is working";
        result = send_request(connection, BEBOSS_EDGE_OP_ECHO, 2u,
                              echo_text, (uint32_t)(sizeof(echo_text) - 1u));
    }

    (void)name_close(connection);
    if (result == EXIT_SUCCESS) {
        (void)puts("PASS BeBoss QNX IPC and heartbeat smoke test completed.");
    }
    return result;
}
