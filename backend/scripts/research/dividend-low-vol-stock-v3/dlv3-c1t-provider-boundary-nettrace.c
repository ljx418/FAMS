/*
 * The C1-T provider boundary L2A — the child-aware network trace.
 *
 * It is an LD_PRELOAD interposer: EVERY process of the tree that loads it records its
 * network SYSCALLS — `socket`, `connect`, `sendto`, `sendmsg` and the DNS resolution
 * (`getaddrinfo`) — with the PID, into the trace file named by C1T_NET_TRACE. The
 * interposer logs the ATTEMPT, before the syscall is made, so a call that the network
 * namespace refuses is still DETECTED.
 *
 * The AF_UNIX sockets are traced APART: they are not network calls, and counting them
 * would make the detector report a false positive on Node's own IPC.
 *
 * It is the equivalent mechanism the contract allows when `strace` is not available: the
 * trace is child-aware by construction, because every child inherits the interposer.
 */

#define _GNU_SOURCE

#include <arpa/inet.h>
#include <dlfcn.h>
#include <fcntl.h>
#include <netdb.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/types.h>
#include <unistd.h>

static void trace(const char *kind, const char *detail) {
  const char *path = getenv("C1T_NET_TRACE");
  if (path == NULL || path[0] == '\0') return;
  int fd = open(path, O_WRONLY | O_CREAT | O_APPEND, 0644);
  if (fd < 0) return;
  char buffer[2048];
  int len = snprintf(buffer, sizeof(buffer), "%s\t%d\t%s\n", kind, (int)getpid(), detail != NULL ? detail : "");
  if (len > 0) {
    ssize_t written = write(fd, buffer, (size_t)len);
    (void)written;
  }
  close(fd);
}

static const char *family_of(int domain) {
  switch (domain) {
    case AF_UNIX: return "unix";
    case AF_INET: return "inet";
    case AF_INET6: return "inet6";
    default: return "other";
  }
}

typedef int (*socket_fn)(int, int, int);

int socket(int domain, int type, int protocol) {
  static socket_fn real = NULL;
  if (real == NULL) real = (socket_fn)dlsym(RTLD_NEXT, "socket");
  char detail[64];
  snprintf(detail, sizeof(detail), "family=%s", family_of(domain));
  /* A UNIX-domain socket is NOT a network call: it is traced apart. */
  trace(domain == AF_UNIX ? "unix_socket" : "socket", detail);
  return real(domain, type, protocol);
}

typedef int (*connect_fn)(int, const struct sockaddr *, socklen_t);

int connect(int fd, const struct sockaddr *addr, socklen_t len) {
  static connect_fn real = NULL;
  if (real == NULL) real = (connect_fn)dlsym(RTLD_NEXT, "connect");
  char detail[256];
  detail[0] = '\0';
  if (addr != NULL && addr->sa_family == AF_INET) {
    const struct sockaddr_in *in = (const struct sockaddr_in *)(const void *)addr;
    inet_ntop(AF_INET, &in->sin_addr, detail, sizeof(detail));
  } else if (addr != NULL && addr->sa_family == AF_INET6) {
    const struct sockaddr_in6 *in6 = (const struct sockaddr_in6 *)(const void *)addr;
    inet_ntop(AF_INET6, &in6->sin6_addr, detail, sizeof(detail));
  } else {
    snprintf(detail, sizeof(detail), "family=%d", addr != NULL ? (int)addr->sa_family : -1);
  }
  if (addr != NULL && addr->sa_family == AF_UNIX) {
    trace("unix_connect", detail);
    return real(fd, addr, len);
  }
  trace("connect", detail);
  return real(fd, addr, len);
}

typedef ssize_t (*sendto_fn)(int, const void *, size_t, int, const struct sockaddr *, socklen_t);

ssize_t sendto(int fd, const void *buffer, size_t length, int flags, const struct sockaddr *addr, socklen_t addrlen) {
  static sendto_fn real = NULL;
  if (real == NULL) real = (sendto_fn)dlsym(RTLD_NEXT, "sendto");
  char detail[256];
  detail[0] = '\0';
  if (addr != NULL && addr->sa_family == AF_INET) {
    const struct sockaddr_in *in = (const struct sockaddr_in *)(const void *)addr;
    inet_ntop(AF_INET, &in->sin_addr, detail, sizeof(detail));
  } else if (addr != NULL && addr->sa_family == AF_INET6) {
    const struct sockaddr_in6 *in6 = (const struct sockaddr_in6 *)(const void *)addr;
    inet_ntop(AF_INET6, &in6->sin6_addr, detail, sizeof(detail));
  } else {
    snprintf(detail, sizeof(detail), "family=%d", addr != NULL ? (int)addr->sa_family : -1);
  }
  if (addr != NULL && addr->sa_family == AF_UNIX) {
    trace("unix_sendto", detail);
    return real(fd, buffer, length, flags, addr, addrlen);
  }
  trace("sendto", detail);
  return real(fd, buffer, length, flags, addr, addrlen);
}

typedef ssize_t (*sendmsg_fn)(int, const struct msghdr *, int);

ssize_t sendmsg(int fd, const struct msghdr *message, int flags) {
  static sendmsg_fn real = NULL;
  if (real == NULL) real = (sendmsg_fn)dlsym(RTLD_NEXT, "sendmsg");
  const char *family = "unknown";
  if (message != NULL && message->msg_name != NULL) {
    const struct sockaddr *addr = (const struct sockaddr *)(const void *)message->msg_name;
    family = family_of(addr->sa_family);
  }
  char detail[128];
  snprintf(detail, sizeof(detail), "family=%s", family);
  if (strcmp(family, "unix") == 0) {
    trace("unix_sendmsg", detail);
  } else {
    trace("sendmsg", detail);
  }
  return real(fd, message, flags);
}

typedef int (*getaddrinfo_fn)(const char *, const char *, const struct addrinfo *, struct addrinfo **);

int getaddrinfo(const char *node, const char *service, const struct addrinfo *hints, struct addrinfo **result) {
  static getaddrinfo_fn real = NULL;
  if (real == NULL) real = (getaddrinfo_fn)dlsym(RTLD_NEXT, "getaddrinfo");
  char detail[1024];
  snprintf(detail, sizeof(detail), "%s|%s", node != NULL ? node : "", service != NULL ? service : "");
  trace("getaddrinfo", detail);
  return real(node, service, hints, result);
}
