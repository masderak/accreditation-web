КАК ЗАПУСТИТЬ НА IPHONE ЗА 0 ₽ И БЕЗ MAC:
1. Создай новый ПУБЛИЧНЫЙ репозиторий на GitHub (например, accreditation-web).
   ВАЖНО: в файлах НЕТ твоего токена — безопасно выкладывать в публичный репо.
2. Загрузи все файлы из этого архива (index.html, style.css, app.js, tests.json, manifest.json, sw.js) в корень репозитория.
3. Зайди в Settings → Pages → Source: Branch main, / (root) → Save.
4. Через 1 минуту откроется ссылка вида https://masderak.github.io/accreditation-web/
5. На iPhone открой её в Safari → «Поделиться» → «На экран „Домой“».
6. Чтобы подключить общую базу результатов с Android: открой «Настройки», введи ключ zarnexis → «Изменить GitHub репозиторий / токен» → вставь свой токен (хранится только локально на этом iPhone).

КАК ПОДПИСАТЬ ANDROID APK В ANDROIDIDE (БЕСПЛАТНО):
1. В терминале AndroidIDE выполни:
   keytool -genkey -v -keystore ~/accreditation.jks -keyalg RSA -keysize 2048 -validity 10000 -alias accreditation
2. Пропиши путь к ~/accreditation.jks, alias и пароль в signingConfigs внутри app/build.gradle.
3. Собирай :app:assembleRelease. Сохрани .jks и пароль!
