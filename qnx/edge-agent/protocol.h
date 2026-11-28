#ifndef BEBOSS_QNX_PROTOCOL_H
#define BEBOSS_QNX_PROTOCOL_H

#include <stdint.h>
#include <sys/iomsg.h>
#include <sys/neutrino.h>

#define BEBOSS_QNX_SERVICE_NAME "beboss/edge_agent"
#define BEBOSS_EDGE_PROTOCOL_VERSION 2u
#define BEBOSS_EDGE_PAYLOAD_BYTES 16384u
#define BEBOSS_EDGE_MSG_TYPE (_IO_MAX + 0x31)

#define BEBOSS_EDGE_OP_HEALTH 1u
#define BEBOSS_EDGE_OP_ECHO 2u
#define BEBOSS_EDGE_OP_RECEIPT 3u

#define BEBOSS_PULSE_WATCHDOG_TICK (_PULSE_CODE_MINAVAIL)
#define BEBOSS_PULSE_CLIENT_HEARTBEAT (_PULSE_CODE_MINAVAIL + 1)

typedef struct {
    uint16_t type;
    uint16_t version;
    uint16_t opcode;
    uint16_t reserved;
    uint32_t sequence;
    uint32_t payload_length;
    unsigned char payload[BEBOSS_EDGE_PAYLOAD_BYTES];
} beboss_edge_request_t;

typedef struct {
    uint16_t version;
    uint16_t status;
    uint32_t sequence;
    uint32_t payload_length;
    char payload[BEBOSS_EDGE_PAYLOAD_BYTES];
} beboss_edge_reply_t;

#endif
