# BeBoss Supabase Auth invitation email

## Hosted callback

New platform administrator invitations are sent with this explicit callback:

`https://be.bossi.workers.dev/reset-password?invite=1`

The Edge Functions `admin-team` and `bootstrap-first-admin` set this redirect themselves. They do not depend on the Supabase project's default Site URL.

## Invitation email template

Use `supabase/templates/invite.html` as the Supabase Auth **Invite user** template.

- Subject: `You're invited to BeBoss — activate your team access`
- Body: paste the complete contents of `web/supabase/templates/invite.html` into Supabase Dashboard → Authentication → Email Templates → Invite user.
- The primary button and fallback link both use Supabase's `{{ .ConfirmationURL }}`. This preserves the one-time invite verification and the explicit `redirectTo` chosen by the server.
- The logo is loaded from `https://be.bossi.workers.dev/beboss-app-logo.png`.

The app uses a branded HTML email with responsive table layout, inline button styles, a plain fallback link, recipient confirmation and a security notice. Email clients do not run arbitrary JavaScript, so the actions are implemented as secure links rather than scripts.

## Hosted Auth URL configuration

In Supabase Dashboard → Authentication → URL Configuration, set:

- Site URL: `https://be.bossi.workers.dev`
- Additional Redirect URLs: `https://be.bossi.workers.dev/**`
- Keep `http://localhost:3000/**` only if local development still needs it.

The Site URL is the safe production fallback when an Auth operation has no explicit redirect. The Additional Redirect URL permits the production password setup callback.

## Important deployment distinction

Deploying a Cloudflare Worker or Supabase Edge Function does **not** publish a hosted project's Auth email template or URL Configuration. The template must be pasted into the hosted Auth Email Templates screen and the URL settings must be saved in the hosted URL Configuration screen. The matching local configuration is recorded in `web/supabase/config.toml`.

## Test after applying

1. Invite a new test administrator from BeBoss Admin → Admin team.
2. Inspect the raw link target in the delivered email; the redirect destination must be `https://be.bossi.workers.dev/reset-password?invite=1`, never `localhost`.
3. Open it in a private browser session, set a password, and confirm the user lands in `/admin`.
4. Confirm an expired or already-used link is rejected by Supabase Auth and no access is granted until the authenticated role grant has been committed.
