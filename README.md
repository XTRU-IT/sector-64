# sector-64

## Запуск

Для разработки нужны Node.js 24 или новее. Запустите `npm start` и откройте
`http://127.0.0.1:8787`. Команда `npm test` проверяет правила игры, аккаунты,
сохранения, онлайн-дуэли и таблицу игроков. Локальный сервер создаёт
`sector64.sqlite` в рабочей папке.

Для входа нужен сайт, зарегистрированный в [Яндекс OAuth](https://oauth.yandex.ru/).
Приложение использует разрешение `login:info` и обратный адрес
`https://wp-games.com/api/auth/callback`. Настройки `YANDEX_CLIENT_ID` и
`YANDEX_CLIENT_SECRET` устанавливаются в окружении сервера. На Selectel
systemd читает их из `/etc/sector64/yandex.env`. Файл принадлежит root и имеет
права 600.

## Выпуск на Selectel

Node.js доступен по пути `/opt/sector64-node/bin/node`. Настройка служб
описана в `ops/selectel/install.sh`, HTTPS и проксирование API — в
`ops/selectel/nginx-site-tls`. Выкладку выполняет
`ops/selectel/Publish-Sector64.ps1 -Revision <коммит-в-main> -Direct`.
Этот вариант передаёт релиз в Selectel через SSH-алиас `sector64`.
Без `-Direct` релиз загружается по тегу с GitHub. После
переключения каталога выпуска systemd перезапускает игровой сервер. Ревизия
сайта доступна по `/revision.txt`, статус API — по `/api/health`.

База находится в `/var/lib/sector64/sector64.sqlite`. Ежедневные резервные
копии сохраняются в `/var/lib/sector64-backup` в течение недели.
