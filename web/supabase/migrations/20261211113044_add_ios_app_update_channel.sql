-- Admin-controlled iOS release metadata. The binary itself is distributed by Apple;
-- this configuration only advertises a published App Store / TestFlight build.
alter table public.app_config
  add column if not exists ios_app_version text not null default '1.0.0',
  add column if not exists ios_app_build text not null default '1',
  add column if not exists ios_app_store_url text not null default '',
  add column if not exists ios_release_notes text not null default '';

comment on column public.app_config.ios_app_version is
  'Latest iOS marketing version already submitted and available through Apple distribution.';
comment on column public.app_config.ios_app_build is
  'Latest iOS CFBundleVersion for the published App Store or TestFlight build.';
comment on column public.app_config.ios_app_store_url is
  'Official HTTPS App Store or TestFlight URL used by the iOS update banner.';
comment on column public.app_config.ios_release_notes is
  'Release notes shown in the iOS update banner.';
