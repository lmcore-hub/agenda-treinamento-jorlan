-- Fixed-name, server-only Vault configuration for this integration.
-- No browser role can execute either function or query decrypted values through them.
create or replace function public.training_get_sondagem_settings()
returns jsonb language plpgsql security definer set search_path=''
as $$
declare openai_value text; plaud_value text;
begin
  select decrypted_secret into openai_value from vault.decrypted_secrets
    where name='training_sondagem_openai_api_key';
  select decrypted_secret into plaud_value from vault.decrypted_secrets
    where name='training_sondagem_plaud_token_encryption_key';
  return jsonb_build_object('OPENAI_API_KEY',openai_value,'PLAUD_TOKEN_ENCRYPTION_KEY',plaud_value);
end;
$$;
revoke all on function public.training_get_sondagem_settings() from public,anon,authenticated;
grant execute on function public.training_get_sondagem_settings() to service_role;

create or replace function public.training_configure_sondagem_settings(
  p_session_token text,p_openai_key text,p_plaud_key text
) returns jsonb language plpgsql security definer set search_path=''
as $$
declare decoded_key bytea;
begin
  if not exists (
    select 1 from public.training_admin_sessions s
    join public.training_admin_users u on u.id=s.user_id
    where s.token::text=p_session_token and s.expires_at>now()
      and u.is_active=true and u.is_super_admin=true
  ) then raise exception 'Somente um superadministrador ativo pode configurar esta integração.'; end if;
  if p_openai_key is null or length(p_openai_key) not between 23 and 4096 or p_openai_key !~ '^sk-[A-Za-z0-9_-]{20,}$' then
    raise exception 'Formato de chave da API inválido.';
  end if;
  if p_plaud_key is null or p_plaud_key !~ '^[A-Za-z0-9+/]{43}=$' then
    raise exception 'A chave de proteção Plaud deve ter 32 bytes em Base64.';
  end if;
  begin decoded_key:=decode(p_plaud_key,'base64');
  exception when others then raise exception 'A chave de proteção Plaud deve ter 32 bytes em Base64.'; end;
  if octet_length(decoded_key)<>32 then
    raise exception 'A chave de proteção Plaud deve ter 32 bytes em Base64.';
  end if;
  -- Atomic first-write only: concurrent configuration cannot overwrite either key.
  perform pg_advisory_xact_lock(hashtextextended('training-sondagem-vault-settings',0));
  if exists (select 1 from vault.secrets where name in
    ('training_sondagem_openai_api_key','training_sondagem_plaud_token_encryption_key')) then
    raise exception 'A integração já foi configurada. Esta operação não substitui chaves existentes.';
  end if;
  begin
    perform vault.create_secret(p_openai_key,'training_sondagem_openai_api_key','API da geração de sondagens; acesso apenas pelo servidor');
    perform vault.create_secret(p_plaud_key,'training_sondagem_plaud_token_encryption_key','Proteção dos tokens OAuth Plaud da integração de sondagens');
  exception when others then
    raise exception 'Não foi possível armazenar a configuração protegida da sondagem.';
  end;
  return jsonb_build_object('configured',true);
end;
$$;
revoke all on function public.training_configure_sondagem_settings(text,text,text) from public,anon,authenticated;
grant execute on function public.training_configure_sondagem_settings(text,text,text) to service_role;
