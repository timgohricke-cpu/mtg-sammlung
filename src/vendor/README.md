# Fremdcode

`supabase.mjs` ist **@supabase/supabase-js 2.120.0** (MIT-Lizenz, https://github.com/supabase/supabase-js),
unverändert zu einer einzelnen ES-Moduldatei gebündelt:

```sh
npm i @supabase/supabase-js@2.120.0 esbuild
echo "export { createClient } from '@supabase/supabase-js';" > entry.mjs
npx esbuild entry.mjs --bundle --format=esm --minify --platform=browser --target=es2020 --legal-comments=eof --outfile=supabase.mjs
```

Die Datei liegt lokal im Repo (kein CDN), wird nur geladen, wenn die gemeinsame Live-Sammlung benutzt wird,
und läuft unter derselben strengen Content-Security-Policy wie der Rest der App.
