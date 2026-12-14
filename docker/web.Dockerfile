FROM nginxinc/nginx-unprivileged:1.27-alpine
COPY docker/web/nginx.conf /etc/nginx/conf.d/default.conf
COPY docker/web/security-headers.conf /etc/nginx/security-headers.conf
COPY docker/web/proxy-api.conf /etc/nginx/proxy-api.conf
COPY public /usr/share/nginx/html
EXPOSE 8080
