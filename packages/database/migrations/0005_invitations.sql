-- ---------------------------------------------------------------------------
-- Fase 03: convite e ativação de usuários
-- ---------------------------------------------------------------------------
-- O administrador convida pelo e-mail. A identidade (core.users) é global e o RLS só mostra ao
-- órgão as pessoas que já têm vínculo com ele; por isso a busca ou criação da identidade passa
-- por uma função SECURITY DEFINER que exige contexto de órgão e devolve apenas o id.
CREATE POLICY invite_provisioning_insert ON core.users FOR INSERT TO nexmind_owner WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY invite_provisioning_update ON core.users FOR UPDATE TO nexmind_owner
  USING (keycloak_subject IS NULL) WITH CHECK (keycloak_subject IS NOT NULL);
--> statement-breakpoint
CREATE POLICY invitation_acceptance ON core.memberships FOR UPDATE TO nexmind_owner
  USING (status = 'invited') WITH CHECK (status = 'active');
--> statement-breakpoint
CREATE FUNCTION core.invite_identity(p_email text, p_full_name text, p_subject text)
RETURNS TABLE (user_id uuid, created boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, core AS $$
DECLARE
  uid uuid;
BEGIN
  IF core.current_tenant_id() IS NULL THEN
    RAISE EXCEPTION 'convite exige contexto de órgão';
  END IF;
  SELECT u.id INTO uid FROM core.users u WHERE lower(u.email) = lower(p_email);
  IF uid IS NOT NULL THEN
    IF p_subject IS NOT NULL THEN
      UPDATE core.users SET keycloak_subject = p_subject
      WHERE id = uid AND keycloak_subject IS NULL;
    END IF;
    RETURN QUERY SELECT uid, false;
    RETURN;
  END IF;
  INSERT INTO core.users (email, full_name, keycloak_subject, status)
  VALUES (lower(p_email), p_full_name, p_subject, 'active')
  RETURNING id INTO uid;
  RETURN QUERY SELECT uid, true;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION core.invite_identity(text, text, text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION core.invite_identity(text, text, text) TO nexmind_app;
--> statement-breakpoint
-- No login, ativa os convites pendentes da pessoa. Se a conta ainda não está ligada ao
-- Keycloak, liga pelo e-mail, mas só quando o provedor confirmou o e-mail (p_email nulo
-- quando não confirmado).
CREATE FUNCTION core.accept_invitations(p_subject text, p_email text)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, core AS $$
DECLARE
  uid uuid;
  accepted integer;
BEGIN
  SELECT u.id INTO uid FROM core.users u WHERE u.keycloak_subject = p_subject;
  IF uid IS NULL AND p_email IS NOT NULL THEN
    UPDATE core.users SET keycloak_subject = p_subject
    WHERE lower(email) = lower(p_email) AND keycloak_subject IS NULL
    RETURNING id INTO uid;
  END IF;
  IF uid IS NULL THEN
    RETURN 0;
  END IF;
  UPDATE core.memberships SET status = 'active', activated_at = now()
  WHERE user_id = uid AND status = 'invited'
    AND (valid_until IS NULL OR valid_until >= current_date);
  GET DIAGNOSTICS accepted = ROW_COUNT;
  RETURN accepted;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION core.accept_invitations(text, text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION core.accept_invitations(text, text) TO nexmind_app;
