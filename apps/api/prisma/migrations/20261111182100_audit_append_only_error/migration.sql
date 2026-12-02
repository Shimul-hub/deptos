-- Report tampering attempts with the generic "raise_exception" code so the
-- message reaches the application unchanged. (The earlier restrict_violation
-- code was reported by the database client as a foreign-key error.)
CREATE OR REPLACE FUNCTION "audit_logs_reject_change"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs is append-only: % is not allowed', TG_OP;
END;
$$ LANGUAGE plpgsql;
