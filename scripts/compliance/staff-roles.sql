-- Staff roles for the quarterly access review (docs/compliance/runbooks/access-review.md).
-- Read-only. Run as the read-only database role from a one-off task, never from a laptop.
-- Lists every moderator and admin, who granted the role and when, and flags
-- roles still held by deleted accounts. Output holds staff email addresses:
-- file it in the private evidence store, not in the repository.
BEGIN TRANSACTION READ ONLY;

SELECT
  ur.role,
  u.email,
  u.id                      AS user_id,
  ur.granted_at,
  granter.email             AS granted_by,
  u.deleted_at IS NOT NULL  AS account_deleted
FROM user_roles ur
JOIN users u            ON u.id = ur.user_id
LEFT JOIN users granter ON granter.id = ur.granted_by
ORDER BY ur.role, ur.granted_at;

ROLLBACK;
