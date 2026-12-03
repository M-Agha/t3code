// Fork-only (FORK.md, "The grant holder"). The background service's launchd job starts this, and it
// execs its arguments: macOS keeps an Accessibility grant on the program launchd starts, so this
// file, built once and never rebuilt, keeps it for every runtime it runs. install.sh builds it.
// Usage: t3-grant-holder <program> [args...]; <program> is a path, never looked up on PATH.
#include <errno.h>
#include <stdio.h>
#include <string.h>
#include <unistd.h>

int main(int argc, char **argv) {
  if (argc < 2) {
    fprintf(stderr, "t3-grant-holder: usage: t3-grant-holder <program> [args...]\n");
    return 2;
  }
  execv(argv[1], &argv[1]);
  fprintf(stderr, "t3-grant-holder: cannot run %s: %s\n", argv[1], strerror(errno));
  return 127;
}
