#!/bin/sh
set -e
UP="${API_HOST:-http://127.0.0.1:5000}"
UP="${UP%/}"
{
  printf '%s\n' 'location /api/ {'
  printf '%s\n' '    resolver 127.0.0.11 valid=30s ipv6=off;'
  printf '    set $tinyops_api_upstream "%s";\n' "$UP"
  printf '%s\n' '    rewrite ^/api/?(.*)$ /$1 break;'
  printf '%s\n' '    proxy_http_version 1.1;'
  printf '%s\n' '    proxy_set_header Host $host;'
  printf '%s\n' '    proxy_set_header X-Real-IP $remote_addr;'
  printf '%s\n' '    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;'
  printf '%s\n' '    proxy_set_header X-Forwarded-Proto $scheme;'
  printf '%s\n' '    proxy_pass $tinyops_api_upstream;'
  printf '%s\n' '}'
} > /etc/nginx/snippets/api_proxy.conf
exec nginx -g "daemon off;"
