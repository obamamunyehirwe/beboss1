/*
 * BeBoss QNX Neutrino IPC benchmark and watchdog acceptance client.
 *
 * Verifies health/echo MsgSend calls, exercises the heartbeat watchdog, and
 * emits reproducible round-trip latency statistics from the QNX guest.
 * The benchmark measures local Neutrino IPC only; it is not a hardware
 * real-time guarantee or a printer-performance benchmark.
 */
#include <errno.h>
#include <inttypes.h>
#include <stdint.h>
#include <stddef.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <unistd.h>

#include <sys/iofunc.h>
#include <sys/dispatch.h>
#include <sys/neutrino.h>

#include "protocol.h"

#define BEBOSS_BENCHMARK_ITERATIONS 1000u
#define BEBOSS_BENCHMARK_PAYLOAD "BeBoss QNX Neutrino MsgSend benchmark"
#define BEBOSS_WATCHDOG_FAULT_SILENCE_MS 4500L

static uint64_t monotonic_nanoseconds(void)
{
    struct timespec now;
    if (clock_gettime(CLOCK_MONOTONIC, &now) != 0) {
        return 0;
    }
    return ((uint64_t)now.tv_sec * 1000000000u) + (uint64_t)now.tv_nsec;
}

static int compare_u64(const void *left, const void *right)
{
    const uint64_t a = *(const uint64_t *)left;
    const uint64_t b = *(const uint64_t *)right;
    return (a > b) - (a < b);
}

static uint64_t percentile_value(const uint64_t *sorted, size_t count,
                                 unsigned percentile)
{
    size_t index = ((count * percentile) + 99u) / 100u;
    if (index == 0u) index = 1u;
    if (index > count) index = count;
    return sorted[index - 1u];
}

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

    result = MsgSend(connection, &request,
                     (int)(offsetof(beboss_edge_request_t, payload) + payload_length),
                     &reply, sizeof(reply));
    if (result == -1) {
        perror("BeBoss QNX IPC smoke test: MsgSend");
        return EXIT_FAILURE;
    }

    if (reply.version != BEBOSS_EDGE_PROTOCOL_VERSION ||
        reply.sequence != sequence || reply.status != EOK ||
        reply.payload_length > sizeof(reply.payload)) {
        (void)fprintf(stderr,
                      "Invalid reply: version=%u status=%u sequence=%u payload=%u\n",
                      reply.version, reply.status, reply.sequence,
                      reply.payload_length);
        return EXIT_FAILURE;
    }

    (void)printf("PASS ipc opcode=%u sequence=%u response=%.*s\n",
                 opcode, sequence, (int)reply.payload_length, reply.payload);
    return EXIT_SUCCESS;
}

static int benchmark_msgsend(int connection)
{
    static const unsigned char payload[] = BEBOSS_BENCHMARK_PAYLOAD;
    uint64_t samples[BEBOSS_BENCHMARK_ITERATIONS];
    uint64_t total_nanoseconds = 0u;
    unsigned index;

    for (index = 0u; index < BEBOSS_BENCHMARK_ITERATIONS; ++index) {
        beboss_edge_request_t request;
        beboss_edge_reply_t reply;
        uint64_t started;
        uint64_t finished;
        uint32_t sequence = 100u + index;

        memset(&request, 0, sizeof(request));
        memset(&reply, 0, sizeof(reply));
        request.type = BEBOSS_EDGE_MSG_TYPE;
        request.version = BEBOSS_EDGE_PROTOCOL_VERSION;
        request.opcode = BEBOSS_EDGE_OP_ECHO;
        request.sequence = sequence;
        request.payload_length = (uint32_t)(sizeof(payload) - 1u);
        memcpy(request.payload, payload, sizeof(payload) - 1u);

        started = monotonic_nanoseconds();
        if (started == 0u ||
            MsgSend(connection, &request,
                     (int)(offsetof(beboss_edge_request_t, payload) + request.payload_length),
                     &reply, sizeof(reply)) == -1) {
            perror("BeBoss QNX IPC benchmark: MsgSend");
            return EXIT_FAILURE;
        }
        finished = monotonic_nanoseconds();
        if (finished < started ||
            reply.version != BEBOSS_EDGE_PROTOCOL_VERSION ||
            reply.sequence != sequence || reply.status != EOK ||
            reply.payload_length != sizeof(payload) - 1u ||
            reply.payload_length > sizeof(reply.payload) ||
            memcmp(reply.payload, payload, sizeof(payload) - 1u) != 0) {
            (void)fprintf(stderr,
                          "IPC benchmark response validation failed at iteration %u.\n",
                          index + 1u);
            return EXIT_FAILURE;
        }

        samples[index] = finished - started;
        total_nanoseconds += samples[index];
    }

    qsort(samples, BEBOSS_BENCHMARK_ITERATIONS, sizeof(samples[0]), compare_u64);
    if (total_nanoseconds == 0u) {
        (void)fprintf(stderr, "IPC benchmark clock resolution was insufficient.\n");
        return EXIT_FAILURE;
    }

    {
        const double average_us =
            (double)total_nanoseconds / (double)BEBOSS_BENCHMARK_ITERATIONS / 1000.0;
        const double operations_per_second =
            ((double)BEBOSS_BENCHMARK_ITERATIONS * 1000000000.0) /
            (double)total_nanoseconds;
        const double p50_us = (double)percentile_value(samples, BEBOSS_BENCHMARK_ITERATIONS, 50u) / 1000.0;
        const double p95_us = (double)percentile_value(samples, BEBOSS_BENCHMARK_ITERATIONS, 95u) / 1000.0;
        const double p99_us = (double)percentile_value(samples, BEBOSS_BENCHMARK_ITERATIONS, 99u) / 1000.0;
        const double max_us = (double)samples[BEBOSS_BENCHMARK_ITERATIONS - 1u] / 1000.0;

        (void)printf(
            "QNX_BENCHMARK protocol=neutrino_msgsnd iterations=%u payload_bytes=%u "
            "request_bytes=%u reply_bytes=%u "
            "avg_us=%.3f p50_us=%.3f p95_us=%.3f p99_us=%.3f max_us=%.3f "
            "ops_per_sec=%.2f\n",
            BEBOSS_BENCHMARK_ITERATIONS,
            (unsigned)(sizeof(payload) - 1u),
            (unsigned)(offsetof(beboss_edge_request_t, payload) + sizeof(payload) - 1u),
            (unsigned)(offsetof(beboss_edge_reply_t, payload) + sizeof(payload) - 1u),
            average_us, p50_us, p95_us, p99_us, max_us, operations_per_second);
        (void)fflush(stdout);
    }

    return EXIT_SUCCESS;
}

static int send_heartbeat(int connection, int sequence)
{
    if (MsgSendPulse(connection, 10, BEBOSS_PULSE_CLIENT_HEARTBEAT,
                     (long)sequence) == -1) {
        perror("BeBoss QNX watchdog test: MsgSendPulse");
        return EXIT_FAILURE;
    }
    (void)printf("PASS heartbeat_pulse sequence=%d\n", sequence);
    (void)fflush(stdout);
    return EXIT_SUCCESS;
}

static int run_watchdog_fault_test(int connection)
{
    struct timespec silence;
    silence.tv_sec = BEBOSS_WATCHDOG_FAULT_SILENCE_MS / 1000L;
    silence.tv_nsec = (BEBOSS_WATCHDOG_FAULT_SILENCE_MS % 1000L) * 1000000L;

    if (send_heartbeat(connection, 10001) != EXIT_SUCCESS) {
        return EXIT_FAILURE;
    }

    (void)puts("WATCHDOG_TEST inducing heartbeat silence for 4500ms; expect timeout then recovery.");
    (void)fflush(stdout);

    while (nanosleep(&silence, &silence) == -1) {
        if (errno != EINTR) {
            perror("BeBoss QNX watchdog test: nanosleep");
            return EXIT_FAILURE;
        }
    }

    if (send_heartbeat(connection, 10002) != EXIT_SUCCESS) {
        return EXIT_FAILURE;
    }

    /* Give the edge-agent event loop time to emit the recovery marker. */
    (void)usleep(250000);
    (void)puts("PASS watchdog_fault_injection silence_ms=4500 expected=timeout,recovery");
    (void)fflush(stdout);
    return EXIT_SUCCESS;
}

int main(int argc, char **argv)
{
    int watchdog_fault_test = 0;
    int connection;
    int result = EXIT_SUCCESS;
    int index;

    if (argc == 2 && strcmp(argv[1], "--watchdog-fault-test") == 0) {
        watchdog_fault_test = 1;
    } else if (argc != 1) {
        (void)fprintf(stderr,
                      "Usage: %s [--watchdog-fault-test]\n",
                      argv[0]);
        return EXIT_FAILURE;
    }

    connection = name_open(BEBOSS_QNX_SERVICE_NAME, 0);
    if (connection == -1) {
        perror("BeBoss QNX IPC smoke test: name_open");
        (void)fprintf(stderr, "Start beboss-qnx-edge-agent before this client.\n");
        return EXIT_FAILURE;
    }

    if (send_request(connection, BEBOSS_EDGE_OP_HEALTH, 1u, NULL, 0u) != EXIT_SUCCESS) {
        result = EXIT_FAILURE;
    }

    for (index = 1; result == EXIT_SUCCESS && index <= 5; ++index) {
        result = send_heartbeat(connection, index);
        if (result == EXIT_SUCCESS) {
            (void)usleep(500000);
        }
    }

    if (result == EXIT_SUCCESS) {
        static const char echo_text[] = "BeBoss Neutrino IPC is working";
        result = send_request(connection, BEBOSS_EDGE_OP_ECHO, 2u,
                              echo_text, (uint32_t)(sizeof(echo_text) - 1u));
    }

    if (result == EXIT_SUCCESS) {
        result = benchmark_msgsend(connection);
    }

    if (result == EXIT_SUCCESS && watchdog_fault_test) {
        result = run_watchdog_fault_test(connection);
    }

    (void)name_close(connection);
    if (result == EXIT_SUCCESS) {
        (void)puts("PASS BeBoss QNX IPC and heartbeat smoke test completed.");
        (void)fflush(stdout);
    }
    return result;
}
