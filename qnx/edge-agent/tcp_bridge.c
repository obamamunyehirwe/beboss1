/*
 * BeBoss QNX TCP-to-Neutrino POS bridge.
 *
 * Accepts a four-byte network-order length followed by a bounded ESC/POS
 * payload, then forwards the payload to beboss/edge_agent with MsgSend.
 * Only private/link-local IPv4 clients are accepted.
 */
#include <arpa/inet.h>
#include <errno.h>
#include <netinet/in.h>
#include <stdint.h>
#include <stddef.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/time.h>
#include <unistd.h>

#include <sys/dispatch.h>
#include <sys/iofunc.h>
#include <sys/neutrino.h>

#include "protocol.h"

#define BEBOSS_POS_BRIDGE_PORT 8799u
#define BEBOSS_POS_BRIDGE_BACKLOG 8
#define BEBOSS_POS_BRIDGE_TIMEOUT 5

static int receive_exact(int socket_fd, void *buffer, size_t length)
{
    unsigned char *cursor = (unsigned char *)buffer;
    size_t received = 0;
    while (received < length) {
        ssize_t count = recv(socket_fd, cursor + received, length - received, 0);
        if (count == 0) return 0;
        if (count < 0) {
            if (errno == EINTR) continue;
            return -1;
        }
        received += (size_t)count;
    }
    return 1;
}

static int send_exact(int socket_fd, const void *buffer, size_t length)
{
    const unsigned char *cursor = (const unsigned char *)buffer;
    size_t sent = 0;
    while (sent < length) {
        ssize_t count = send(socket_fd, cursor + sent, length - sent, 0);
        if (count < 0) {
            if (errno == EINTR) continue;
            return -1;
        }
        if (count == 0) return -1;
        sent += (size_t)count;
    }
    return 0;
}

static int is_private_ipv4(uint32_t network_address)
{
    uint32_t ip = ntohl(network_address);
    return ((ip >> 24) == 10u) ||
           ((ip >> 24) == 127u) ||
           ((ip >> 20) == 0xAC1u) ||
           ((ip >> 16) == 0xC0A8u) ||
           ((ip >> 16) == 0xA9FEu);
}

static int agent_accepts_receipt(const char *payload, uint32_t expected_bytes)
{
    char expected_length[32];

    if (payload == NULL || strncmp(payload, "{\"accepted\":true,", 17u) != 0) {
        return 0;
    }
    if (strstr(payload, "\"kind\":\"escpos\"") == NULL) {
        return 0;
    }
    (void)snprintf(expected_length, sizeof(expected_length),
                   "\"bytes\":%u", expected_bytes);
    return strstr(payload, expected_length) != NULL;
}

static void handle_client(int socket_fd, int edge_connection, uint32_t *sequence)
{
    uint32_t network_length;
    uint32_t payload_length;
    beboss_edge_request_t request;
    beboss_edge_reply_t reply;
    char response[BEBOSS_EDGE_PAYLOAD_BYTES + 2u];
    size_t response_length;
    int accepted = 0;

    if (receive_exact(socket_fd, &network_length, sizeof(network_length)) != 1) {
        return;
    }
    payload_length = ntohl(network_length);
    if (payload_length == 0u || payload_length > BEBOSS_EDGE_PAYLOAD_BYTES) {
        static const char invalid[] = "{\"accepted\":false,\"error\":\"invalid ESC/POS payload length\"}\n";
        (void)send_exact(socket_fd, invalid, sizeof(invalid) - 1u);
        return;
    }

    memset(&request, 0, sizeof(request));
    memset(&reply, 0, sizeof(reply));
    request.type = BEBOSS_EDGE_MSG_TYPE;
    request.version = BEBOSS_EDGE_PROTOCOL_VERSION;
    request.opcode = BEBOSS_EDGE_OP_RECEIPT;
    request.sequence = ++(*sequence);
    request.payload_length = payload_length;

    if (receive_exact(socket_fd, request.payload, payload_length) != 1) {
        return;
    }

    if (MsgSend(edge_connection, &request,
                (int)(offsetof(beboss_edge_request_t, payload) + payload_length),
                &reply, sizeof(reply)) == -1) {
        (void)snprintf(response, sizeof(response),
                       "{\"accepted\":false,\"error\":\"Neutrino MsgSend failed\",\"errno\":%d}\n",
                       errno);
    } else if (reply.version != BEBOSS_EDGE_PROTOCOL_VERSION ||
               reply.sequence != request.sequence || reply.status != EOK ||
               reply.payload_length == 0u ||
               reply.payload_length > sizeof(reply.payload)) {
        (void)snprintf(response, sizeof(response),
                       "{\"accepted\":false,\"error\":\"invalid Neutrino reply\",\"sequence\":%u}\n",
                       request.sequence);
    } else {
        char agent_reply[BEBOSS_EDGE_PAYLOAD_BYTES + 1u];
        memcpy(agent_reply, reply.payload, reply.payload_length);
        agent_reply[reply.payload_length] = '\0';
        if (!agent_accepts_receipt(agent_reply, payload_length)) {
            (void)snprintf(response, sizeof(response),
                           "{\"accepted\":false,\"error\":\"edge agent did not accept the receipt\",\"sequence\":%u}\n",
                           request.sequence);
        } else {
            (void)snprintf(response, sizeof(response),
                           "{\"accepted\":true,\"sequence\":%u,\"agentReply\":%.*s}\n",
                           request.sequence, (int)reply.payload_length, agent_reply);
            accepted = 1;
        }
    }

    response_length = strlen(response);
    if (send_exact(socket_fd, response, response_length) == 0 && accepted) {
        (void)printf("TCP_RECEIPT_ACCEPTED sequence=%u bytes=%u\n",
                     request.sequence, payload_length);
        (void)fflush(stdout);
    }
}

int main(void)
{
    struct sockaddr_in address;
    int server_socket;
    int edge_connection;
    int reuse = 1;
    uint32_t sequence = 1000u;

    (void)signal(SIGPIPE, SIG_IGN);
    edge_connection = name_open(BEBOSS_QNX_SERVICE_NAME, 0);
    if (edge_connection == -1) {
        perror("BeBoss POS bridge: name_open edge agent");
        return EXIT_FAILURE;
    }

    server_socket = socket(AF_INET, SOCK_STREAM, 0);
    if (server_socket == -1) {
        perror("BeBoss POS bridge: socket");
        (void)name_close(edge_connection);
        return EXIT_FAILURE;
    }
    (void)setsockopt(server_socket, SOL_SOCKET, SO_REUSEADDR, &reuse, sizeof(reuse));

    memset(&address, 0, sizeof(address));
    address.sin_family = AF_INET;
    address.sin_addr.s_addr = htonl(INADDR_ANY);
    address.sin_port = htons(BEBOSS_POS_BRIDGE_PORT);
    if (bind(server_socket, (struct sockaddr *)&address, sizeof(address)) == -1 ||
        listen(server_socket, BEBOSS_POS_BRIDGE_BACKLOG) == -1) {
        perror("BeBoss POS bridge: bind/listen");
        (void)close(server_socket);
        (void)name_close(edge_connection);
        return EXIT_FAILURE;
    }

    (void)printf("TCP_READY port=%u service=%s private_ipv4_only=1\n",
                 BEBOSS_POS_BRIDGE_PORT, BEBOSS_QNX_SERVICE_NAME);
    (void)fflush(stdout);

    for (;;) {
        struct sockaddr_in peer;
        socklen_t peer_length = sizeof(peer);
        struct timeval timeout;
        int client_socket = accept(server_socket, (struct sockaddr *)&peer, &peer_length);
        if (client_socket == -1) {
            if (errno == EINTR) continue;
            perror("BeBoss POS bridge: accept");
            continue;
        }
        if (!is_private_ipv4(peer.sin_addr.s_addr)) {
            (void)close(client_socket);
            continue;
        }

        timeout.tv_sec = BEBOSS_POS_BRIDGE_TIMEOUT;
        timeout.tv_usec = 0;
        (void)setsockopt(client_socket, SOL_SOCKET, SO_RCVTIMEO, &timeout, sizeof(timeout));
        (void)setsockopt(client_socket, SOL_SOCKET, SO_SNDTIMEO, &timeout, sizeof(timeout));
        handle_client(client_socket, edge_connection, &sequence);
        (void)close(client_socket);
    }

    (void)close(server_socket);
    (void)name_close(edge_connection);
    return EXIT_FAILURE;
}
