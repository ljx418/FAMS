/* Fixed official workbook transport. The CA file is the only anchor source. */
#include <openssl/ssl.h>
#include <openssl/err.h>
#include <openssl/pem.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <errno.h>
#include <unistd.h>

static int verify_chain(X509_STORE_CTX *ctx, void *extra) {
    STACK_OF(X509) *original = X509_STORE_CTX_get0_untrusted(ctx);
    STACK_OF(X509) *chain = sk_X509_new_null();
    int result = 0;
    if (!chain) return 0;
    for (int i = 0; i < sk_X509_num(original); i++)
        if (!sk_X509_push(chain, sk_X509_value(original, i))) goto out;
    if (extra && !sk_X509_push(chain, extra)) goto out;
    X509_STORE_CTX_set0_untrusted(ctx, chain);
    result = X509_verify_cert(ctx);
    X509_STORE_CTX_set0_untrusted(ctx, original);
out:
    sk_X509_free(chain);
    return result;
}

int main(int argc, char **argv) {
    const char *host = "www.swsresearch.com";
    const char *ca = "/etc/ssl/certs/ca-certificates.crt";
    const char *issuer = "/issuer.der";
    const char *paths[] = {
        "/swindex/pdf/SwClass2021/StockClassifyUse_stock.xls",
        "/swindex/pdf/SwClass2021/SwClassCode_2021.xls"
    };
    if (argc != 3 || (strcmp(argv[2],"0") && strcmp(argv[2],"1"))) return 2;
    char *end = NULL;
    long fd = strtol(argv[1], &end, 10);
    if (!*argv[1] || *end || fd < 3 || fd > 65535) return 2;
    const char *mode = getenv("FAMS_C1T_SWS");
    if (!mode) return 2;
    if (!strcmp(mode, "fixture")) {
        ca = "/work/fixture-root.pem";
        issuer = getenv("FAMS_TEST_NO_INTERMEDIATE") ? NULL : "/work/fixture-issuer.der";
        if (getenv("FAMS_TEST_WRONG_HOST")) host = "wrong.example";
    } else if (strcmp(mode, "live")) return 2;
    BIO *file = issuer ? BIO_new_file(issuer, "rb") : NULL;
    X509 *extra = file ? d2i_X509_bio(file, NULL) : NULL;
    BIO_free(file);
    SSL_CTX *ctx = SSL_CTX_new(TLS_client_method());
    SSL *ssl = NULL;
    int result = 2;
    if ((issuer && !extra) || !ctx ||
        !SSL_CTX_set_min_proto_version(ctx, TLS1_2_VERSION) ||
        !SSL_CTX_load_verify_file(ctx, ca)) goto done;
    SSL_CTX_set_options(ctx, SSL_OP_NO_RENEGOTIATION | SSL_OP_NO_COMPRESSION);
    SSL_CTX_set_verify(ctx, SSL_VERIFY_PEER, NULL);
    SSL_CTX_set_cert_verify_callback(ctx, verify_chain, extra);
    ssl = SSL_new(ctx);
    if (!ssl || !SSL_set_tlsext_host_name(ssl, host) || !SSL_set1_host(ssl, host) ||
        !SSL_set_fd(ssl, (int)fd) || SSL_connect(ssl) != 1 ||
        SSL_get_verify_result(ssl) != X509_V_OK) goto done;
    char request[1024];
    int len = snprintf(request, sizeof(request),
        "GET %s HTTP/1.1\r\nHost: %s\r\nAccept-Encoding: identity\r\nConnection: close\r\n\r\n",
        paths[argv[2][0] - '0'], host);
    if (len <= 0 || len >= (int)sizeof(request) || SSL_write(ssl, request, len) != len) goto done;
    fprintf(stderr, "VERIFIED_TLS_GET_SENT\n");
    unsigned char buffer[8192];
    for (;;) {
        int n = SSL_read(ssl, buffer, sizeof(buffer));
        if (n <= 0) {
            if (SSL_get_error(ssl, n) == SSL_ERROR_ZERO_RETURN) {
                result = 0;
                SSL_shutdown(ssl);
            }
            break;
        }
        if (fwrite(buffer, 1, (size_t)n, stdout) != (size_t)n || fflush(stdout)) break;
    }
done:
    if (result) {
        if (ssl) fprintf(stderr, "TLS_VERIFY_RESULT=%ld\n", SSL_get_verify_result(ssl));
        ERR_print_errors_fp(stderr);
    }
    SSL_free(ssl);
    SSL_CTX_free(ctx);
    X509_free(extra);
    return result;
}
