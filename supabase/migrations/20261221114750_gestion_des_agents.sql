alter table public.agents
  add column email text,
  add column doit_changer_mdp boolean not null default false;
update public.agents a set email = u.email from auth.users u where u.id = a.id and a.email is null;

-- L'agent connecté doit il encore remplacer son mot de passe provisoire ?
create or replace function public.dois_je_changer_mdp()
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select a.doit_changer_mdp from public.agents a where a.id = (select auth.uid()) and a.actif), false)
$$;

-- Appelée par l'agent juste après avoir choisi son propre mot de passe
create or replace function public.mot_de_passe_change()
returns void language sql security definer set search_path = '' as $$
  update public.agents set doit_changer_mdp = false where id = (select auth.uid())
$$;

-- Modifier un agent : réservé au maire et au service finance
create or replace function public.modifier_agent(
  p_agent_id uuid, p_nom text, p_telephone text, p_role public.role_agent, p_code_agent text, p_actif boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare v_commune uuid := private.ma_commune(); v_avant public.agents%rowtype; v_code text := nullif(upper(trim(p_code_agent)), '');
begin
  if v_commune is null or not private.a_role('maire','finance') then
    raise exception 'Accès refusé : réservé au maire et au service finance'; end if;
  select * into v_avant from public.agents where id = p_agent_id and commune_id = v_commune for update;
  if not found then raise exception 'Agent introuvable'; end if;
  if p_agent_id = (select auth.uid()) and (p_role <> v_avant.role or not p_actif) then
    raise exception 'Vous ne pouvez pas changer votre propre rôle ni désactiver votre propre compte'; end if;
  if coalesce(length(trim(p_nom)), 0) < 3 then raise exception 'Nom obligatoire'; end if;
  if p_role in ('collecteur','regie') and v_code is null then
    raise exception 'Un code agent est obligatoire pour un collecteur ou la régie'; end if;
  if v_code is not null and v_code !~ '^[A-Z0-9]{2,6}$' then
    raise exception 'Code agent : 2 à 6 lettres ou chiffres'; end if;
  -- Un code déjà imprimé sur des reçus ne change plus
  if v_avant.code_agent is not null and v_code is distinct from v_avant.code_agent
     and exists (select 1 from public.paiements where encaisse_par = p_agent_id) then
    raise exception 'Cet agent a déjà encaissé : son code (%) figure sur des reçus et ne peut plus changer', v_avant.code_agent; end if;

  update public.agents set nom = trim(p_nom), telephone = nullif(trim(p_telephone), ''), role = p_role, code_agent = v_code, actif = p_actif
   where id = p_agent_id;

  if not exists (select 1 from public.agents where commune_id = v_commune and actif and role in ('maire','finance')) then
    raise exception 'Il doit rester au moins un compte actif maire ou finance'; end if;

  perform private.journaliser(v_commune, 'modification_agent', 'agents', p_agent_id,
    jsonb_build_object('nom', trim(p_nom), 'role', p_role, 'actif', p_actif,
      'ancien_role', v_avant.role, 'etait_actif', v_avant.actif));
exception when unique_violation then
  raise exception 'Ce code agent est déjà utilisé';
end $$;

revoke all on function public.dois_je_changer_mdp(), public.mot_de_passe_change(),
  public.modifier_agent(uuid, text, text, public.role_agent, text, boolean) from public, anon;
grant execute on function public.dois_je_changer_mdp(), public.mot_de_passe_change(),
  public.modifier_agent(uuid, text, text, public.role_agent, text, boolean) to authenticated;
