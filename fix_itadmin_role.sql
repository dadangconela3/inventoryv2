-- Fix: Add 'itadmin' to profiles_role_check constraint
ALTER TABLE "public"."profiles" DROP CONSTRAINT "profiles_role_check";

ALTER TABLE "public"."profiles" ADD CONSTRAINT "profiles_role_check" 
  CHECK (("role" = ANY (ARRAY[
    'admin_produksi'::text, 
    'admin_indirect'::text, 
    'admin_dept'::text, 
    'supervisor'::text, 
    'hrga'::text, 
    'itadmin'::text
  ])));
