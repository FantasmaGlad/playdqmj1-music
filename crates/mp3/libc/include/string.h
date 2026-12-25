#pragma once
#include <stddef.h>

char *strchr(const char *text, int sign);
char *strncat(char *to, const char *from, size_t size);
char *strncpy(char *to, const char *from, size_t size);
int memcmp(const void *one, const void *other, size_t size);
int strncmp(const char *one, const char *other, size_t size);
size_t strlen(const char *text);
void *memcpy(void *to, const void *from, size_t size);
void *memmove(void *to, const void *from, size_t size);
void *memset(void *to, int byte, size_t size);
