# Marketing email list

Only email people who opted in. The Privacy Policy promises this.

People opt in with the unchecked box on the sign-up form, the same box on onboarding step 1
(Google sign-ups and older accounts), or Settings → Notifications → "Product updates and tips".
That Settings toggle is also how they opt out.

Needs `supabase/migrations/20261204_marketing_opt_in.sql` to have been run.

## Get the list

Run this in the Supabase dashboard → SQL Editor:

```sql
select u.email, np.marketing_opt_in_at, np.marketing_opt_in_source
from notification_preferences np
join auth.users u on u.id = np.user_id
where np.marketing_opt_in
  and u.email is not null
order by np.marketing_opt_in_at;
```

Pull a fresh list right before each send, so anyone who opted out since is left off.

## Rules for every marketing email

- Every marketing email needs a working unsubscribe link. Point it at Settings → Notifications
  (`https://clipdash.org/settings?tab=notifications`; they sign in and switch the toggle off),
  or handle unsubscribe replies by hand and turn the flag off for them.
- Don't paste the list into logs, analytics, GitHub, or anywhere public. Keep the export off the repo.
- Transactional emails (post succeeded/failed, reconnect) are separate and don't depend on this flag.
