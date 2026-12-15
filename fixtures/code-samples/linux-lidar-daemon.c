#include <errno.h>
#include <pthread.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/epoll.h>
#include <sys/inotify.h>
#include <sys/timerfd.h>
#include <unistd.h>

#define MAX_EVENTS 16

static pthread_mutex_t frame_lock;
static char sensor_tag[32];

static void *lidar_worker(void *arg) {
    const char *iface = (const char *)arg;
    // prctl(PR_SET_NAME, "ignored_comment");
    pthread_mutex_lock(&frame_lock);
    strcpy(sensor_tag, iface);
    printf("lidar_worker bound to %s\n", sensor_tag);
    pthread_mutex_unlock(&frame_lock);
    return NULL;
}

int main(int argc, char **argv) {
    const char *dev_name = argc > 1 ? argv[1] : "lidar0";
    pthread_t worker;

    pthread_mutex_init(&frame_lock, NULL);

    int epfd = epoll_create1(EPOLL_CLOEXEC);
    int tfd = timerfd_create(CLOCK_MONOTONIC, TFD_NONBLOCK);
    int ifd = inotify_init();
    if (epfd < 0 || tfd < 0 || ifd < 0) {
        return EXIT_FAILURE;
    }

    if (pthread_create(&worker, NULL, lidar_worker, (void *)dev_name) != 0) {
        return EXIT_FAILURE;
    }

    pid_t child = fork();
    if (child == 0) {
        _exit(0);
    }

    struct epoll_event events[MAX_EVENTS];
    int nfds = epoll_wait(epfd, events, MAX_EVENTS, 10);
    printf("polled %d lidar descriptors\n", nfds);

    pthread_join(worker, NULL);
    close(ifd);
    close(tfd);
    close(epfd);
    return 0;
}
