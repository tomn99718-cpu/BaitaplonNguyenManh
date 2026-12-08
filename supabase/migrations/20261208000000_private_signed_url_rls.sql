-- =====================================================================
-- NGUYỄN MẠNH HUCESUPPORTER — SCHEMA & HARDENED RLS CHO PRIVATE BUCKET
-- Hỗ trợ: Private Storage Bucket + Signed URL 60s + OTP Email JWT Auth
-- =====================================================================

-- 1. Bảng lưu metadata tài liệu & phân quyền Gmail
create table if not exists public.docshield_docs (
  id text primary key,
  title text not null,
  type text not null,
  source text not null,
  cloud_url text,
  storage_path text,
  size_label text,
  permissions jsonb default '{}'::jsonb,
  layers jsonb default '[]'::jsonb,
  admin_email text default 'hucesupporter@gmail.com',
  created_at timestamptz default now()
);

alter table public.docshield_docs add column if not exists storage_path text;
alter table public.docshield_docs add column if not exists layers jsonb default '[]'::jsonb;
alter table public.docshield_docs add column if not exists admin_email text default 'hucesupporter@gmail.com';

-- 2. Bảng nhật ký bảo mật (Forensic Audit Log)
create table if not exists public.docshield_logs (
  id text primary key,
  email text,
  device_id text,
  doc_title text,
  severity text,
  detail text,
  created_at timestamptz default now()
);

-- 3. Bật RLS chặt chẽ theo JWT của Admin & Khách hàng xác thực OTP
alter table public.docshield_docs enable row level security;
alter table public.docshield_logs enable row level security;

drop policy if exists "DocShield Docs Full Access" on public.docshield_docs;
drop policy if exists "DocShield Admin Full Manage" on public.docshield_docs;
drop policy if exists "DocShield Client Read Authorized" on public.docshield_docs;

-- Admin xác thực qua Supabase Auth JWT được toàn quyền thêm/sửa/xóa tài liệu
create policy "DocShield Admin Full Manage" on public.docshield_docs
  for all to authenticated
  using (lower(auth.jwt() ->> 'email') = lower(coalesce(admin_email, 'hucesupporter@gmail.com')))
  with check (lower(auth.jwt() ->> 'email') = lower(coalesce(admin_email, 'hucesupporter@gmail.com')));

-- Khách hàng đã xác thực OTP Email chỉ được đọc metadata tài liệu có Gmail mình trong permissions
create policy "DocShield Client Read Authorized" on public.docshield_docs
  for select to authenticated
  using (permissions ? lower(auth.jwt() ->> 'email'));

-- Nhật ký bảo mật: Cho phép ghi nhận sự kiện vi phạm (Insert), chỉ Admin mới được đọc/xóa
drop policy if exists "DocShield Logs Full Access" on public.docshield_logs;
drop policy if exists "DocShield Logs Insert Audit" on public.docshield_logs;
drop policy if exists "DocShield Logs Admin Select" on public.docshield_logs;

create policy "DocShield Logs Insert Audit" on public.docshield_logs
  for insert to anon, authenticated
  with check (true);

create policy "DocShield Logs Admin Select" on public.docshield_logs
  for select to authenticated
  using (lower(auth.jwt() ->> 'email') = 'hucesupporter@gmail.com');

-- 4. Hàm RPC tăng lượt xem & gắn Device ID an toàn phía Server (tránh ghi đè toàn bảng từ client)
create or replace function public.consume_docshield_view(
  p_doc_id text,
  p_email text,
  p_device_id text
) returns jsonb
language plpgsql
security definer
as $$
declare
  v_doc public.docshield_docs%rowtype;
  v_perm jsonb;
  v_views_used int;
  v_max_views int;
  v_max_devices int;
  v_devices jsonb;
begin
  select * into v_doc from public.docshield_docs where id = p_doc_id for update;
  if not found then
    raise exception 'DOC_NOT_FOUND';
  end if;

  v_perm := v_doc.permissions -> lower(p_email);
  if v_perm is null then
    raise exception 'UNAUTHORIZED_EMAIL';
  end if;

  if coalesce((v_perm ->> 'revoked')::boolean, false) then
    raise exception 'ACCESS_REVOKED';
  end if;

  v_views_used := coalesce((v_perm ->> 'viewsUsed')::int, 0);
  v_max_views := coalesce((v_perm ->> 'maxViews')::int, 0);
  v_max_devices := coalesce((v_perm ->> 'maxDevices')::int, 0);
  v_devices := coalesce(v_perm -> 'devices', '[]'::jsonb);

  if v_max_views > 0 and v_views_used >= v_max_views then
    raise exception 'VIEW_LIMIT_REACHED';
  end if;

  if not (v_devices ? p_device_id) then
    if v_max_devices > 0 and jsonb_array_length(v_devices) >= v_max_devices then
      raise exception 'DEVICE_LIMIT_REACHED';
    end if;
    v_devices := v_devices || to_jsonb(p_device_id);
  end if;

  v_perm := jsonb_set(v_perm, '{viewsUsed}', to_jsonb(v_views_used + 1));
  v_perm := jsonb_set(v_perm, '{devices}', v_devices);

  update public.docshield_docs
  set permissions = jsonb_set(permissions, array[lower(p_email)], v_perm)
  where id = p_doc_id;

  return v_perm;
end;
$$;

-- 5. Chuyển Storage Bucket 'docshield-files' sang PRIVATE (chặn tải trực tiếp URL công khai)
insert into storage.buckets (id, name, public)
values ('docshield-files', 'docshield-files', false)
on conflict (id) do update set public = false;

drop policy if exists "DocShield Public Read" on storage.objects;
drop policy if exists "DocShield Public Upload" on storage.objects;
drop policy if exists "DocShield Public Update" on storage.objects;
drop policy if exists "DocShield Public Delete" on storage.objects;
drop policy if exists "DocShield Private Admin Storage" on storage.objects;
drop policy if exists "DocShield Private Verified Client Read" on storage.objects;

-- Admin được upload/sửa/xóa file trong Private Bucket
create policy "DocShield Private Admin Storage" on storage.objects
  for all to authenticated
  using (
    bucket_id = 'docshield-files'
    and lower(auth.jwt() ->> 'email') = 'hucesupporter@gmail.com'
  )
  with check (
    bucket_id = 'docshield-files'
    and lower(auth.jwt() ->> 'email') = 'hucesupporter@gmail.com'
  );

-- Khách hàng đã xác thực OTP Email được phép xin Signed URL 60s cho đúng file được cấp quyền
create policy "DocShield Private Verified Client Read" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'docshield-files'
    and exists (
      select 1 from public.docshield_docs d
      where d.storage_path = storage.objects.name
        and (d.permissions ? lower(auth.jwt() ->> 'email'))
        and coalesce((d.permissions -> lower(auth.jwt() ->> 'email') ->> 'revoked')::boolean, false) = false
    )
  );

notify pgrst, 'reload schema';
