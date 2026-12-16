-- A declined community request is kept (D006): the person can ask again 30 days
-- after the decline, and a host can let them in at any time. Additive only.
ALTER TYPE "membership_status" ADD VALUE IF NOT EXISTS 'declined';
