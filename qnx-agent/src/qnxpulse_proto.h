#ifndef QNXPULSE_PROTO_H
#define QNXPULSE_PROTO_H

#include <stddef.h>
#include <stdint.h>
#include <sys/types.h>

#define QNXPULSE_DEV_PATH "/dev/qnxpulse"
#define QNXPULSE_MAX_THREADS 64
#define QNXPULSE_JSON_BUF_BYTES 8192

typedef struct {
    pid_t pid;
    uint32_t tid;
    int32_t priority;
    int32_t real_priority;
    int32_t policy;
    uint32_t state;
    int32_t cpu_core;
    pid_t blocked_on_pid;
    char name[32];
} qnxpulse_thread_sample_t;

typedef struct {
    uint64_t sequence_id;
    uint64_t timestamp_ns;
    size_t thread_count;
    qnxpulse_thread_sample_t threads[QNXPULSE_MAX_THREADS];
    char json_frame[QNXPULSE_JSON_BUF_BYTES];
    size_t json_len;
} qnxpulse_snapshot_t;

#endif /* QNXPULSE_PROTO_H */
