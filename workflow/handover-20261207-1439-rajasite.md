# Handover - rajasite chat - 07.12.2026
What: new static personal page for rajasatyajitbanerjee.com (Raja Satyajit Banerjee), served by kcportal-caddy-1.
Files: mkt/rsb/index.html, mkt/rsb/photo.jpg, mkt/rsb/raja-satyajit-banerjee.vcf (served from /srv/mkt/rsb via existing ./mkt mount);
       Caddyfile.kc - appended blocks rajasatyajitbanerjee.com (file_server) and www.rajasatyajitbanerjee.com (301 to apex). Backup: Caddyfile.kc.bak-rsb
Portal code: untouched. No container restart; no deploy.sh build.
NOTE for all chats: the caddy container was reading a STALE copy of Caddyfile.kc (bind mount pinned to an old inode).
       Applied with: docker cp Caddyfile.kc kcportal-caddy-1:/tmp/Caddyfile.live && docker exec kcportal-caddy-1 caddy reload --config /tmp/Caddyfile.live
       Edit Caddyfile.kc in place (no sed -i / editors that replace the file) or recreate caddy after editing.
DNS: zone added to Cloudflare (consultbanerjee account, NS nick/alexandra, all DNS-only): A @ and www -> 189.72.147.132; mail A -> 207.174.213.131 (Globehost); MX 0 mail; SPF TXT.
Checks after change: kclegal.us, portal, search, admin, repository, eoffice = 200; social = 303 (login redirect).
ARCH-FLAGS: none.
