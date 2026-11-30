# Netzwerk-Viz

Familien- und Stakeholder-Netzwerke als statische Web-App. Die Web-Oberflaeche liegt in `static/` und kann mit GitHub Pages ausgeliefert werden. Supabase stellt Anmeldung, Datenbank und Row Level Security (RLS) bereit.

## Architektur

- `static/`: HTML, CSS und JavaScript; GitHub Pages veroeffentlicht ausschliesslich dieses Verzeichnis.
- `static/supabase-config.js`: Supabase-Projekt-URL und Publishable Key. Dieser Key ist fuer Browser-Code vorgesehen und kein Ersatz fuer RLS.
- `supabase/migrations/`: versionierte Datenbankschemata und RLS-Regeln. Bei einem neuen Supabase-Projekt die Migrationen in Dateireihenfolge anwenden.
- `supabase/functions/`: Edge Functions. Die Admin-Oberflaeche benoetigt `manage-network-access`; die Funktion muss separat im Supabase-Projekt deployed sein.
- `supabase/config.toml`: Supabase-CLI-Projektkonfiguration und JWT-Pruefung fuer die Admin-Edge-Function.
- `app.py`, `seed.py`, `netzwerk.db`: lokaler FastAPI/SQLite-Prototyp fuer Entwicklung; nicht Teil des Pages-Deployments.

Die GitHub-Pages-Seite kann oeffentlich erreichbar sein, aber echte Netzwerkdaten werden nur fuer authentifizierte Mitglieder freigegeben. Die RLS-Migrationen entziehen `anon` den Tabellenzugriff. Vor dem Hosting trotzdem die Supabase-Policies und Netzwerkmitgliedschaften pruefen.

## Lokal starten

Voraussetzung: Python 3.11 oder neuer.

```powershell
py -m http.server 8001 --directory static
```

App: `http://127.0.0.1:8001/`

Fluechtiger Beispieldatensatz: `http://127.0.0.1:8001/?demo=1`

Der Demo-Modus speichert Aenderungen nur im Arbeitsspeicher des Browsers. Fuer echte Anmeldung muss `static/supabase-config.js` auf ein Supabase-Projekt zeigen.

## GitHub Pages einrichten

1. Ein privates GitHub-Repository anlegen und den lokalen Projektordner dorthin verbinden.
2. Den Quellstand pruefen und committen. `netzwerk.db`, Excel-Dateien, `.env` und die virtuelle Umgebung sind durch `.gitignore` ausgeschlossen.
3. Unter **Settings > Pages** als Build source **GitHub Actions** auswaehlen.
4. Den Branch `main` pushen. `.github/workflows/pages.yml` baut ein Pages-Artefakt aus `static/` und laesst lokale Daten- und Entwicklungsdateien aus.
5. Die resultierende URL notieren, typischerweise `https://OWNER.github.io/REPOSITORY/`.
6. Diese exakte URL in Supabase unter **Authentication > URL Configuration** als Site URL setzen und als Redirect URL erlauben. Den lokalen Entwicklungs-URL ebenfalls erlauben, falls benoetigt.
7. Unter **Authentication > Email** den Mailversand fuer den produktiven Einsatz konfigurieren. Die App unterstuetzt Passwort-Anmeldung und weiterhin Magic Links fuer bereits eingeladene Nutzer (`shouldCreateUser: false`).

GitHub Pages hostet die statische Oberflaeche; es stellt keine privaten API-Secrets bereit und fuehrt keine FastAPI-Prozesse aus. Niemals einen Supabase `service_role` Key in `static/`, GitHub Actions Build-Artefakte oder den Browser geben.

## Ersten Nutzer spaeter einladen

Noch keine Einladung wird durch diesen Ablauf automatisch verschickt. Fuer eine manuelle erste Einladung:

1. In Supabase unter **Authentication > Users** die Person ueber **Invite user** einladen.
2. Wenn die Person nur ein Netzwerk sehen soll, im Supabase SQL Editor die Mitgliedschaft eintragen. Platzhalter ersetzen:

```sql
insert into public.network_members (network_id, user_id, role)
select 'NETWORK_UUID'::uuid, id, 'viewer'
from auth.users
where lower(email) = lower('PERSON_EMAIL')
on conflict (network_id, user_id)
do update set role = excluded.role;
```

3. Fuer Bearbeitungsrechte `viewer` durch `editor` ersetzen. `owner` kann Netzwerk und Mitglieder verwalten.
4. Die Person oeffnet den Einladungslink aus ihrer E-Mail auf der Pages-URL und legt dort ein Passwort fest. Danach meldet sie sich normalerweise mit E-Mail-Adresse und Passwort an; die Ansicht **Anmeldelink** bleibt als Alternative verfuegbar.
5. Bei einem vergessenen Passwort waehlt die Person **Passwort vergessen?** und folgt dem Recovery-Link aus der E-Mail. Ein Login legt keine neuen Konten an; die Auth-Einladung muss vorher erfolgt sein.

Die Admin-Oberflaeche zum Einladen und Verwalten von Mitgliedern ruft `manage-network-access` auf. Vor Nutzung dieser UI muss die Edge Function deployed und getestet sein. Der manuelle GitHub-Actions-Workflow `Deploy Supabase access function` setzt `APP_ORIGINS` auf die GitHub-Pages-Origin und die lokalen Entwicklungs-Origins und deployed die Funktion auf das konfigurierte Supabase-Projekt. Die URL-Pfade gehoeren nicht in diese Origin-Liste.

Vor dem ersten Lauf unter GitHub **Settings > Secrets and variables > Actions** ein Repository-Secret `SUPABASE_ACCESS_TOKEN` anlegen. Den Token im Supabase-Dashboard unter den Account Access Tokens erstellen und direkt als Secret eintragen; niemals im Chat, in einer Datei oder als normalen Actions-Parameter hinterlegen. Danach in **Actions > Deploy Supabase access function > Run workflow** den Branch `main` auswaehlen und starten. Der Workflow versendet keine Einladungen.

Die Supabase Edge-Function-Laufzeit stellt `SUPABASE_URL`, `SUPABASE_ANON_KEY` und `SUPABASE_SERVICE_ROLE_KEY` bereit. Der Service-Role Key wird nicht in GitHub gespeichert oder an den Browser ausgeliefert.

Die initiale Person mit App-Admin-Rechten muss zuerst in Supabase **Authentication > Users** eingeladen werden. Danach im Supabase SQL Editor die Rolle freischalten:

```sql
insert into public.app_admins (user_id)
select id from auth.users
where lower(email) = lower('ADMIN_EMAIL')
on conflict (user_id) do nothing;
```

Nach dem ersten Login kann diese Person die Admin-Oberflaeche verwenden und regulaere Netzwerkmitglieder einladen. Die `SUPABASE_SERVICE_ROLE_KEY` wird von Supabase fuer Edge Functions bereitgestellt und bleibt serverseitig; sie gehoert niemals in GitHub-Secrets fuer den Pages-Build oder in den Browser.

## Daten- und Sicherheitsregeln

- Keine echten Familien- oder Excel-Daten in Git committen.
- Keine Service-Role Keys, SMTP-Passwoerter oder Supabase-Access-Tokens in Frontend-Dateien oder Workflow-Dateien speichern.
- Publishable Key ist oeffentlich; Zugriff wird durch Supabase Auth und RLS geregelt.
- Vor einer Einladung pruefen, dass der Nutzer nur die vorgesehenen Netzwerkmitgliedschaften erhaelt.
