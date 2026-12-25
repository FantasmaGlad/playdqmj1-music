#pragma once
#include <stddef.h>

int abs(int x);
long strtol(const char *text, char **end, int base);
void *calloc(size_t count, size_t size);
void free(void *block);
void qsort(void *base, size_t count, size_t size, int (*compare)(const void *, const void *));
