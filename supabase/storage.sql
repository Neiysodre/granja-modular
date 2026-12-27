-- Execute no SQL Editor do projeto Supabase para habilitar anexos privados.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'farm-attachments',
  'farm-attachments',
  false,
  10485760,
  array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'application/pdf']
)
on conflict (id) do update
set public = false,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Farm members can upload attachments" on storage.objects;
create policy "Farm members can upload attachments"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'farm-attachments'
    and exists (
      select 1
      from public.records as record
      where record.id::text = (storage.foldername(name))[2]
        and record.farm_id = ((storage.foldername(name))[1])::uuid
    )
  );

drop policy if exists "Farm members can read attachments" on storage.objects;
create policy "Farm members can read attachments"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'farm-attachments'
    and public.is_farm_member(((storage.foldername(name))[1])::uuid)
  );

drop policy if exists "Farm members can delete attachments" on storage.objects;
create policy "Farm members can delete attachments"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'farm-attachments'
    and public.is_farm_member(((storage.foldername(name))[1])::uuid)
  );
