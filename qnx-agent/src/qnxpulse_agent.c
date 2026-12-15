#include <devctl.h>
#include <errno.h>
#include <fcntl.h>
#include <pthread.h>
#include <signal.h>
#include <stdbool.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/dispatch.h>
#include <sys/iofunc.h>
#include <sys/neutrino.h>
#include <sys/procfs.h>
#include <sys/resmgr.h>
#include <sys/slog2.h>
#include <time.h>
#include <unistd.h>

#include "qnxpulse_proto.h"

static pthread_mutex_t g_snapshot_mtx;
static qnxpulse_snapshot_t g_snapshot;
static slog2_buffer_t g_slog_buf = NULL;
static volatile sig_atomic_t g_running = 1;

static void handle_signal(int signo) {
    (void)signo;
    g_running = 0;
}

static int init_pi_mutex(pthread_mutex_t *mtx) {
    pthread_mutexattr_t attr;
    if (pthread_mutexattr_init(&attr) != 0) {
        return -1;
    }
    if (pthread_mutexattr_setprotocol(&attr, PTHREAD_PRIO_INHERIT) != 0) {
        pthread_mutexattr_destroy(&attr);
        return -1;
    }
    int rc = pthread_mutex_init(mtx, &attr);
    pthread_mutexattr_destroy(&attr);
    return rc;
}

static uint64_t clock_monotonic_ns(void) {
    struct timespec ts = { 0 };
    if (clock_gettime(CLOCK_MONOTONIC, &ts) != 0) {
        return 0ULL;
    }
    return ((uint64_t)ts.tv_sec * 1000000000ULL) + (uint64_t)ts.tv_nsec;
}

static int sample_proc_thread(pid_t pid, uint32_t tid, qnxpulse_thread_sample_t *out) {
    char proc_path[64];
    int n = snprintf(proc_path, sizeof(proc_path), "/proc/%d/as", (int)pid);
    if (n <= 0 || (size_t)n >= sizeof(proc_path)) {
        return -1;
    }

    int fd = open(proc_path, O_RDONLY | O_CLOEXEC);
    if (fd < 0) {
        return -1;
    }

    procfs_status status;
    memset(&status, 0, sizeof(status));
    status.tid = (int32_t)tid;

    int rc = devctl(fd, DCMD_PROC_TIDSTATUS, &status, sizeof(status), NULL);
    close(fd);
    if (rc != EOK) {
        return -1;
    }

    out->pid = status.pid;
    out->tid = (uint32_t)status.tid;
    out->priority = status.priority;
    out->real_priority = status.real_priority;
    out->policy = status.policy;
    out->state = (uint32_t)status.state;
    out->cpu_core = (int32_t)status.last_cpu;
    out->blocked_on_pid = (status.blocked.wait.pid > 0) ? status.blocked.wait.pid : 0;
    snprintf(out->name, sizeof(out->name), "pid_%d", (int)pid);
    return 0;
}

static int probe_channel_health(int coid) {
    uint64_t timeout_ns = 250000ULL;
    uint32_t ping_req = 0x50554C53U;
    uint32_t ping_rep = 0U;

    TimerTimeout(CLOCK_MONOTONIC, _NTO_TIMEOUT_SEND | _NTO_TIMEOUT_REPLY, NULL, &timeout_ns, NULL);
    return MsgSend(coid, &ping_req, sizeof(ping_req), &ping_rep, sizeof(ping_rep));
}

static void format_snapshot_json(qnxpulse_snapshot_t *snap) {
    size_t offset = 0;
    int written = snprintf(
        snap->json_frame,
        sizeof(snap->json_frame),
        "{\"nodeName\":\"qnx8-target\",\"sequenceId\":%llu,\"timestampNs\":%llu,\"threads\":[",
        (unsigned long long)snap->sequence_id,
        (unsigned long long)snap->timestamp_ns
    );
    if (written < 0 || (size_t)written >= sizeof(snap->json_frame)) {
        snap->json_len = 0;
        return;
    }
    offset = (size_t)written;

    for (size_t i = 0; i < snap->thread_count; i++) {
        const qnxpulse_thread_sample_t *t = &snap->threads[i];
        bool boosted = t->priority > t->real_priority;
        int item_len = snprintf(
            snap->json_frame + offset,
            sizeof(snap->json_frame) - offset,
            "%s{\"pid\":%d,\"tid\":%u,\"name\":\"%s\",\"basePriority\":%d,"
            "\"effectivePriority\":%d,\"priorityBoosted\":%s,\"state\":%u,"
            "\"blockedOnPid\":%d,\"cpuCore\":%d}",
            (i > 0) ? "," : "",
            (int)t->pid,
            t->tid,
            t->name,
            t->real_priority,
            t->priority,
            boosted ? "true" : "false",
            t->state,
            (int)t->blocked_on_pid,
            t->cpu_core
        );
        if (item_len < 0 || offset + (size_t)item_len >= sizeof(snap->json_frame) - 4) {
            break;
        }
        offset += (size_t)item_len;
    }

    int tail_len = snprintf(
        snap->json_frame + offset,
        sizeof(snap->json_frame) - offset,
        "]}\n"
    );
    if (tail_len > 0 && offset + (size_t)tail_len < sizeof(snap->json_frame)) {
        offset += (size_t)tail_len;
    }
    snap->json_len = offset;
}

static void *sampler_thread(void *arg) {
    (void)arg;
    struct timespec next_tick = { 0 };
    clock_gettime(CLOCK_MONOTONIC, &next_tick);

    while (g_running) {
        qnxpulse_thread_sample_t self_sample;
        memset(&self_sample, 0, sizeof(self_sample));

        int got_self = sample_proc_thread(getpid(), 1U, &self_sample);

        pthread_mutex_lock(&g_snapshot_mtx);
        g_snapshot.sequence_id += 1ULL;
        g_snapshot.timestamp_ns = clock_monotonic_ns();
        g_snapshot.thread_count = 0;
        if (got_self == 0) {
            g_snapshot.threads[0] = self_sample;
            g_snapshot.thread_count = 1;
        }
        format_snapshot_json(&g_snapshot);
        pthread_mutex_unlock(&g_snapshot_mtx);

        next_tick.tv_nsec += 500000000L;
        if (next_tick.tv_nsec >= 1000000000L) {
            next_tick.tv_sec += 1;
            next_tick.tv_nsec -= 1000000000L;
        }
        clock_nanosleep(CLOCK_MONOTONIC, TIMER_ABSTIME, &next_tick, NULL);
    }

    return NULL;
}

static int io_read_handler(resmgr_context_t *ctp, io_read_t *msg, RESMGR_OCB_T *ocb) {
    int status = iofunc_read_verify(ctp, msg, ocb, NULL);
    if (status != EOK) {
        return status;
    }
    if ((msg->i.xtype & _IO_XTYPE_MASK) != _IO_XTYPE_NONE) {
        return ENOSYS;
    }

    static char reply_buf[QNXPULSE_JSON_BUF_BYTES];
    size_t avail = 0;

    pthread_mutex_lock(&g_snapshot_mtx);
    avail = g_snapshot.json_len;
    if (avail > sizeof(reply_buf)) {
        avail = sizeof(reply_buf);
    }
    if (avail > 0) {
        memcpy(reply_buf, g_snapshot.json_frame, avail);
    }
    pthread_mutex_unlock(&g_snapshot_mtx);

    size_t nleft = (ocb->offset >= (off_t)avail) ? 0 : (avail - (size_t)ocb->offset);
    size_t nbytes = (msg->i.nbytes < nleft) ? msg->i.nbytes : nleft;

    if (nbytes > 0) {
        SETIOV(ctp->iov, reply_buf + ocb->offset, nbytes);
        _IO_SET_READ_NBYTES(ctp, (int)nbytes);
        ocb->offset += (off_t)nbytes;
        return _RESMGR_NPARTS(1);
    }

    _IO_SET_READ_NBYTES(ctp, 0);
    return EOK;
}

int main(void) {
    signal(SIGINT, handle_signal);
    signal(SIGTERM, handle_signal);

    slog2_buffer_set_config_t slog_cfg = { 0 };
    slog_cfg.num_buffers = 1;
    slog_cfg.buffer_set_name = "qnxpulse_agent";
    slog_cfg.verbosity_level = SLOG2_INFO;
    slog2_register(&slog_cfg, &g_slog_buf, 0);

    if (init_pi_mutex(&g_snapshot_mtx) != 0) {
        slog2f(g_slog_buf, 1, SLOG2_ERROR, "Failed to initialize PTHREAD_PRIO_INHERIT mutex");
        return EXIT_FAILURE;
    }

    memset(&g_snapshot, 0, sizeof(g_snapshot));
    format_snapshot_json(&g_snapshot);

    dispatch_t *dpp = dispatch_create();
    if (dpp == NULL) {
        slog2f(g_slog_buf, 1, SLOG2_ERROR, "dispatch_create() failed");
        return EXIT_FAILURE;
    }

    resmgr_attr_t resmgr_attr;
    memset(&resmgr_attr, 0, sizeof(resmgr_attr));
    resmgr_attr.nparts_max = 1;
    resmgr_attr.msg_max_size = 2048;

    resmgr_connect_funcs_t connect_funcs;
    resmgr_io_funcs_t io_funcs;
    iofunc_attr_t io_attr;

    iofunc_func_init(_RESMGR_CONNECT_NFUNCS, &connect_funcs, _RESMGR_IO_NFUNCS, &io_funcs);
    io_funcs.read = io_read_handler;
    iofunc_attr_init(&io_attr, S_IFNAM | 0444, 0, 0);

    int resmgr_id = resmgr_attach(
        dpp,
        &resmgr_attr,
        QNXPULSE_DEV_PATH,
        _FTYPE_ANY,
        0,
        &connect_funcs,
        &io_funcs,
        &io_attr
    );
    if (resmgr_id == -1) {
        slog2f(g_slog_buf, 1, SLOG2_ERROR, "resmgr_attach(%s) failed", QNXPULSE_DEV_PATH);
        dispatch_destroy(dpp);
        return EXIT_FAILURE;
    }

    int chid = ChannelCreate(0);
    int self_coid = (chid >= 0) ? ConnectAttach(0, 0, chid, _NTO_SIDE_CHANNEL, 0) : -1;
    if (self_coid >= 0) {
        (void)probe_channel_health(self_coid);
        ConnectDetach(self_coid);
    }
    if (chid >= 0) {
        ChannelDestroy(chid);
    }

    pthread_t worker_tid;
    if (pthread_create(&worker_tid, NULL, sampler_thread, NULL) != 0) {
        slog2f(g_slog_buf, 1, SLOG2_ERROR, "pthread_create(sampler_thread) failed");
        resmgr_detach(dpp, resmgr_id, _RESMGR_DETACH_ALL);
        dispatch_destroy(dpp);
        return EXIT_FAILURE;
    }

    slog2f(g_slog_buf, 1, SLOG2_INFO, "Mounted QNX 8.0 telemetry resource manager at %s", QNXPULSE_DEV_PATH);

    dispatch_context_t *ctp = dispatch_context_alloc(dpp);
    while (g_running && ctp != NULL) {
        if (dispatch_block(ctp) == NULL) {
            if (errno == EINTR) {
                continue;
            }
            break;
        }
        dispatch_handler(ctp);
    }

    g_running = 0;
    pthread_join(worker_tid, NULL);
    if (ctp != NULL) {
        dispatch_context_free(ctp);
    }
    resmgr_detach(dpp, resmgr_id, _RESMGR_DETACH_ALL);
    dispatch_destroy(dpp);
    pthread_mutex_destroy(&g_snapshot_mtx);
    return EXIT_SUCCESS;
}
