


SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;


COMMENT ON SCHEMA "public" IS 'standard public schema';



CREATE EXTENSION IF NOT EXISTS "pg_graphql" WITH SCHEMA "graphql";






CREATE EXTENSION IF NOT EXISTS "pg_stat_statements" WITH SCHEMA "extensions";






CREATE EXTENSION IF NOT EXISTS "pgcrypto" WITH SCHEMA "extensions";






CREATE EXTENSION IF NOT EXISTS "supabase_vault" WITH SCHEMA "vault";






CREATE EXTENSION IF NOT EXISTS "uuid-ossp" WITH SCHEMA "extensions";






CREATE OR REPLACE FUNCTION "public"."delete_user_completely"("user_id" "uuid") RETURNS boolean
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
    caller_role TEXT;
BEGIN
    -- Check if caller is HRGA
    SELECT role INTO caller_role FROM profiles WHERE id = auth.uid();
    
    IF caller_role != 'hrga' THEN
        RAISE EXCEPTION 'Only HRGA can delete users';
    END IF;
    
    -- Don't allow deleting yourself
    IF user_id = auth.uid() THEN
        RAISE EXCEPTION 'Cannot delete your own account';
    END IF;
    
    -- Delete from profiles first
    DELETE FROM profiles WHERE id = user_id;
    
    -- Delete from auth.users
    DELETE FROM auth.users WHERE id = user_id;
    
    RETURN TRUE;
END;
$$;


ALTER FUNCTION "public"."delete_user_completely"("user_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_next_doc_sequence"("p_dept_code" "text", "p_year" integer) RETURNS integer
    LANGUAGE "plpgsql"
    AS $$
DECLARE
  v_next_number INTEGER;
BEGIN
  -- Insert or update sequence
  INSERT INTO doc_sequences (dept_code, year, last_number)
  VALUES (p_dept_code, p_year, 1)
  ON CONFLICT (dept_code, year)
  DO UPDATE SET last_number = doc_sequences.last_number + 1
  RETURNING last_number INTO v_next_number;
  
  RETURN v_next_number;
END;
$$;


ALTER FUNCTION "public"."get_next_doc_sequence"("p_dept_code" "text", "p_year" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_user_department_codes"("p_user_id" "uuid") RETURNS "text"[]
    LANGUAGE "plpgsql" SECURITY DEFINER
    AS $$
BEGIN
  RETURN ARRAY(
    SELECT d.code
    FROM user_departments ud
    JOIN departments d ON ud.department_id = d.id
    WHERE ud.user_id = p_user_id
  );
END;
$$;


ALTER FUNCTION "public"."get_user_department_codes"("p_user_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."handle_new_user"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    AS $$
BEGIN
  INSERT INTO public.profiles (id, email, full_name, role)
  VALUES (
    NEW.id,
    NEW.email,
    COALESCE(NEW.raw_user_meta_data->>'full_name', split_part(NEW.email, '@', 1)),
    COALESCE(NEW.raw_user_meta_data->>'role', 'admin_dept')
  );
  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."handle_new_user"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."is_supervisor_of_department"("p_user_id" "uuid", "p_dept_code" "text") RETURNS boolean
    LANGUAGE "plpgsql" SECURITY DEFINER
    AS $$
BEGIN
  RETURN EXISTS (
    SELECT 1
    FROM user_departments ud
    JOIN departments d ON ud.department_id = d.id
    JOIN profiles p ON ud.user_id = p.id
    WHERE ud.user_id = p_user_id
      AND d.code = p_dept_code
      AND p.role = 'supervisor'
  );
END;
$$;


ALTER FUNCTION "public"."is_supervisor_of_department"("p_user_id" "uuid", "p_dept_code" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."revert_stock_on_incoming_delete"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    AS $$
BEGIN
  UPDATE items
  SET current_stock = current_stock - OLD.quantity
  WHERE id = OLD.item_id;
  RETURN OLD;
END;
$$;


ALTER FUNCTION "public"."revert_stock_on_incoming_delete"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."update_push_subscriptions_updated_at"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."update_push_subscriptions_updated_at"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."update_stock_on_incoming"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    AS $$
BEGIN
  UPDATE items
  SET current_stock = current_stock + NEW.quantity
  WHERE id = NEW.item_id;
  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."update_stock_on_incoming"() OWNER TO "postgres";

SET default_tablespace = '';

SET default_table_access_method = "heap";


CREATE TABLE IF NOT EXISTS "public"."departments" (
    "id" "uuid" DEFAULT "extensions"."uuid_generate_v4"() NOT NULL,
    "code" "text" NOT NULL,
    "name" "text" NOT NULL,
    "category" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"(),
    CONSTRAINT "departments_category_check" CHECK (("category" = ANY (ARRAY['production'::"text", 'indirect'::"text", 'other'::"text"])))
);


ALTER TABLE "public"."departments" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."doc_sequences" (
    "id" "uuid" DEFAULT "extensions"."uuid_generate_v4"() NOT NULL,
    "dept_code" "text" NOT NULL,
    "year" integer NOT NULL,
    "last_number" integer DEFAULT 0
);


ALTER TABLE "public"."doc_sequences" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."incoming_stock" (
    "id" "uuid" DEFAULT "extensions"."uuid_generate_v4"() NOT NULL,
    "po_number" character varying(100) NOT NULL,
    "incoming_date" timestamp without time zone NOT NULL,
    "notes" "text",
    "created_by" "uuid",
    "created_at" timestamp without time zone DEFAULT "now"(),
    "updated_at" timestamp without time zone DEFAULT "now"()
);


ALTER TABLE "public"."incoming_stock" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."incoming_stock_items" (
    "id" "uuid" DEFAULT "extensions"."uuid_generate_v4"() NOT NULL,
    "incoming_id" "uuid",
    "item_id" "uuid",
    "quantity" integer NOT NULL,
    "created_at" timestamp without time zone DEFAULT "now"(),
    CONSTRAINT "incoming_stock_items_quantity_check" CHECK (("quantity" > 0))
);


ALTER TABLE "public"."incoming_stock_items" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."items" (
    "id" "uuid" DEFAULT "extensions"."uuid_generate_v4"() NOT NULL,
    "name" "text" NOT NULL,
    "sku" "text" NOT NULL,
    "unit" "text" NOT NULL,
    "current_stock" integer DEFAULT 0,
    "min_stock" integer DEFAULT 0,
    "created_at" timestamp with time zone DEFAULT "now"()
);


ALTER TABLE "public"."items" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."notifications" (
    "id" "uuid" DEFAULT "extensions"."uuid_generate_v4"() NOT NULL,
    "user_id" "uuid",
    "message" "text" NOT NULL,
    "is_read" boolean DEFAULT false,
    "link" "text",
    "created_at" timestamp with time zone DEFAULT "now"()
);


ALTER TABLE "public"."notifications" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."pickup_batches" (
    "id" "uuid" DEFAULT "extensions"."uuid_generate_v4"() NOT NULL,
    "schedule_date" timestamp with time zone NOT NULL,
    "hrga_status" "text" DEFAULT 'pending'::"text",
    "hrga_signature_url" "text",
    "created_at" timestamp with time zone DEFAULT "now"(),
    CONSTRAINT "pickup_batches_hrga_status_check" CHECK (("hrga_status" = ANY (ARRAY['pending'::"text", 'approved'::"text", 'rejected'::"text"])))
);


ALTER TABLE "public"."pickup_batches" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."profiles" (
    "id" "uuid" NOT NULL,
    "email" "text" NOT NULL,
    "full_name" "text",
    "role" "text" DEFAULT 'admin_dept'::"text" NOT NULL,
    "department_id" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"(),
    "username" "text",
    CONSTRAINT "profiles_role_check" CHECK (("role" = ANY (ARRAY['admin_produksi'::"text", 'admin_indirect'::"text", 'admin_dept'::"text", 'supervisor'::"text", 'hrga'::"text"])))
);


ALTER TABLE "public"."profiles" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."push_subscriptions" (
    "id" "uuid" DEFAULT "extensions"."uuid_generate_v4"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "endpoint" "text" NOT NULL,
    "p256dh" "text" NOT NULL,
    "auth" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"(),
    "updated_at" timestamp with time zone DEFAULT "now"()
);


ALTER TABLE "public"."push_subscriptions" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."request_items" (
    "id" "uuid" DEFAULT "extensions"."uuid_generate_v4"() NOT NULL,
    "request_id" "uuid",
    "item_id" "uuid",
    "quantity" integer NOT NULL,
    CONSTRAINT "request_items_quantity_check" CHECK (("quantity" > 0))
);


ALTER TABLE "public"."request_items" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."requests" (
    "id" "uuid" DEFAULT "extensions"."uuid_generate_v4"() NOT NULL,
    "doc_number" "text" NOT NULL,
    "requester_id" "uuid",
    "dept_code" "text",
    "status" "text" DEFAULT 'pending'::"text",
    "rejection_reason" "text",
    "batch_id" "uuid",
    "admin_signature_url" "text",
    "spv_signature_url" "text",
    "created_at" timestamp with time zone DEFAULT "now"(),
    "updated_at" timestamp with time zone DEFAULT "now"(),
    CONSTRAINT "requests_status_check" CHECK (("status" = ANY (ARRAY['pending'::"text", 'approved_spv'::"text", 'rejected'::"text", 'scheduled'::"text", 'completed'::"text"])))
);


ALTER TABLE "public"."requests" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."user_departments" (
    "id" "uuid" DEFAULT "extensions"."uuid_generate_v4"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "department_id" "uuid" NOT NULL,
    "is_primary" boolean DEFAULT false,
    "created_at" timestamp with time zone DEFAULT "now"()
);


ALTER TABLE "public"."user_departments" OWNER TO "postgres";


COMMENT ON TABLE "public"."user_departments" IS 'Junction table for many-to-many relationship between users and departments. Allows supervisors to manage multiple departments.';



COMMENT ON COLUMN "public"."user_departments"."is_primary" IS 'Indicates the primary/main department for the user. Used for display purposes.';



ALTER TABLE ONLY "public"."departments"
    ADD CONSTRAINT "departments_code_key" UNIQUE ("code");



ALTER TABLE ONLY "public"."departments"
    ADD CONSTRAINT "departments_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."doc_sequences"
    ADD CONSTRAINT "doc_sequences_dept_code_year_key" UNIQUE ("dept_code", "year");



ALTER TABLE ONLY "public"."doc_sequences"
    ADD CONSTRAINT "doc_sequences_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."incoming_stock_items"
    ADD CONSTRAINT "incoming_stock_items_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."incoming_stock"
    ADD CONSTRAINT "incoming_stock_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."incoming_stock"
    ADD CONSTRAINT "incoming_stock_po_number_key" UNIQUE ("po_number");



ALTER TABLE ONLY "public"."items"
    ADD CONSTRAINT "items_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."items"
    ADD CONSTRAINT "items_sku_key" UNIQUE ("sku");



ALTER TABLE ONLY "public"."notifications"
    ADD CONSTRAINT "notifications_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."pickup_batches"
    ADD CONSTRAINT "pickup_batches_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."profiles"
    ADD CONSTRAINT "profiles_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."profiles"
    ADD CONSTRAINT "profiles_username_key" UNIQUE ("username");



ALTER TABLE ONLY "public"."push_subscriptions"
    ADD CONSTRAINT "push_subscriptions_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."push_subscriptions"
    ADD CONSTRAINT "push_subscriptions_user_id_endpoint_key" UNIQUE ("user_id", "endpoint");



ALTER TABLE ONLY "public"."request_items"
    ADD CONSTRAINT "request_items_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."requests"
    ADD CONSTRAINT "requests_doc_number_key" UNIQUE ("doc_number");



ALTER TABLE ONLY "public"."requests"
    ADD CONSTRAINT "requests_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."user_departments"
    ADD CONSTRAINT "user_departments_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."user_departments"
    ADD CONSTRAINT "user_departments_user_id_department_id_key" UNIQUE ("user_id", "department_id");



CREATE INDEX "idx_incoming_stock_date" ON "public"."incoming_stock" USING "btree" ("incoming_date");



CREATE INDEX "idx_incoming_stock_items_incoming_id" ON "public"."incoming_stock_items" USING "btree" ("incoming_id");



CREATE INDEX "idx_incoming_stock_items_item_id" ON "public"."incoming_stock_items" USING "btree" ("item_id");



CREATE INDEX "idx_incoming_stock_po_number" ON "public"."incoming_stock" USING "btree" ("po_number");



CREATE INDEX "idx_profiles_username" ON "public"."profiles" USING "btree" ("username");



CREATE INDEX "idx_push_subscriptions_user_id" ON "public"."push_subscriptions" USING "btree" ("user_id");



CREATE INDEX "idx_user_departments_dept_id" ON "public"."user_departments" USING "btree" ("department_id");



CREATE INDEX "idx_user_departments_user_id" ON "public"."user_departments" USING "btree" ("user_id");



CREATE OR REPLACE TRIGGER "trigger_revert_stock_on_incoming_delete" BEFORE DELETE ON "public"."incoming_stock_items" FOR EACH ROW EXECUTE FUNCTION "public"."revert_stock_on_incoming_delete"();



CREATE OR REPLACE TRIGGER "trigger_update_stock_on_incoming" AFTER INSERT ON "public"."incoming_stock_items" FOR EACH ROW EXECUTE FUNCTION "public"."update_stock_on_incoming"();



CREATE OR REPLACE TRIGGER "update_push_subscriptions_updated_at" BEFORE UPDATE ON "public"."push_subscriptions" FOR EACH ROW EXECUTE FUNCTION "public"."update_push_subscriptions_updated_at"();



ALTER TABLE ONLY "public"."incoming_stock"
    ADD CONSTRAINT "incoming_stock_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."profiles"("id");



ALTER TABLE ONLY "public"."incoming_stock_items"
    ADD CONSTRAINT "incoming_stock_items_incoming_id_fkey" FOREIGN KEY ("incoming_id") REFERENCES "public"."incoming_stock"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."incoming_stock_items"
    ADD CONSTRAINT "incoming_stock_items_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "public"."items"("id");



ALTER TABLE ONLY "public"."notifications"
    ADD CONSTRAINT "notifications_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("id");



ALTER TABLE ONLY "public"."profiles"
    ADD CONSTRAINT "profiles_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "public"."departments"("id");



ALTER TABLE ONLY "public"."profiles"
    ADD CONSTRAINT "profiles_id_fkey" FOREIGN KEY ("id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."push_subscriptions"
    ADD CONSTRAINT "push_subscriptions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."request_items"
    ADD CONSTRAINT "request_items_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "public"."items"("id");



ALTER TABLE ONLY "public"."request_items"
    ADD CONSTRAINT "request_items_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "public"."requests"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."requests"
    ADD CONSTRAINT "requests_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "public"."pickup_batches"("id");



ALTER TABLE ONLY "public"."requests"
    ADD CONSTRAINT "requests_dept_code_fkey" FOREIGN KEY ("dept_code") REFERENCES "public"."departments"("code");



ALTER TABLE ONLY "public"."requests"
    ADD CONSTRAINT "requests_requester_id_fkey" FOREIGN KEY ("requester_id") REFERENCES "public"."profiles"("id");



ALTER TABLE ONLY "public"."user_departments"
    ADD CONSTRAINT "user_departments_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "public"."departments"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."user_departments"
    ADD CONSTRAINT "user_departments_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("id") ON DELETE CASCADE;



CREATE POLICY "Admin can insert items" ON "public"."items" FOR INSERT WITH CHECK ((EXISTS ( SELECT 1
   FROM "public"."profiles" "p"
  WHERE (("p"."id" = "auth"."uid"()) AND ("p"."role" = ANY (ARRAY['admin_produksi'::"text", 'admin_indirect'::"text", 'admin_dept'::"text", 'hrga'::"text"]))))));



CREATE POLICY "Allow profile creation" ON "public"."profiles" FOR INSERT WITH CHECK (true);



CREATE POLICY "Batches are viewable by everyone" ON "public"."pickup_batches" FOR SELECT USING (true);



CREATE POLICY "Departments are viewable by everyone" ON "public"."departments" FOR SELECT USING (true);



CREATE POLICY "HRGA can delete incoming stock" ON "public"."incoming_stock" FOR DELETE USING ((EXISTS ( SELECT 1
   FROM "public"."profiles"
  WHERE (("profiles"."id" = "auth"."uid"()) AND ("profiles"."role" = 'hrga'::"text")))));



CREATE POLICY "HRGA can delete incoming stock items" ON "public"."incoming_stock_items" FOR DELETE USING ((EXISTS ( SELECT 1
   FROM "public"."profiles"
  WHERE (("profiles"."id" = "auth"."uid"()) AND ("profiles"."role" = 'hrga'::"text")))));



CREATE POLICY "HRGA can delete profiles" ON "public"."profiles" FOR DELETE USING ((EXISTS ( SELECT 1
   FROM "public"."profiles" "p"
  WHERE (("p"."id" = "auth"."uid"()) AND ("p"."role" = 'hrga'::"text")))));



CREATE POLICY "HRGA can delete user departments" ON "public"."user_departments" FOR DELETE USING ((EXISTS ( SELECT 1
   FROM "public"."profiles"
  WHERE (("profiles"."id" = "auth"."uid"()) AND ("profiles"."role" = 'hrga'::"text")))));



CREATE POLICY "HRGA can insert incoming stock" ON "public"."incoming_stock" FOR INSERT WITH CHECK ((EXISTS ( SELECT 1
   FROM "public"."profiles"
  WHERE (("profiles"."id" = "auth"."uid"()) AND ("profiles"."role" = 'hrga'::"text")))));



CREATE POLICY "HRGA can insert incoming stock items" ON "public"."incoming_stock_items" FOR INSERT WITH CHECK ((EXISTS ( SELECT 1
   FROM "public"."profiles"
  WHERE (("profiles"."id" = "auth"."uid"()) AND ("profiles"."role" = 'hrga'::"text")))));



CREATE POLICY "HRGA can insert user departments" ON "public"."user_departments" FOR INSERT WITH CHECK ((EXISTS ( SELECT 1
   FROM "public"."profiles"
  WHERE (("profiles"."id" = "auth"."uid"()) AND ("profiles"."role" = 'hrga'::"text")))));



CREATE POLICY "HRGA can manage batches" ON "public"."pickup_batches" FOR UPDATE USING ((EXISTS ( SELECT 1
   FROM "public"."profiles"
  WHERE (("profiles"."id" = "auth"."uid"()) AND ("profiles"."role" = 'hrga'::"text")))));



CREATE POLICY "HRGA can manage items" ON "public"."items" USING ((EXISTS ( SELECT 1
   FROM "public"."profiles" "p"
  WHERE (("p"."id" = "auth"."uid"()) AND ("p"."role" = 'hrga'::"text")))));



CREATE POLICY "HRGA can update all profiles" ON "public"."profiles" FOR UPDATE USING ((EXISTS ( SELECT 1
   FROM "public"."profiles" "p"
  WHERE (("p"."id" = "auth"."uid"()) AND ("p"."role" = 'hrga'::"text"))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM "public"."profiles" "p"
  WHERE (("p"."id" = "auth"."uid"()) AND ("p"."role" = 'hrga'::"text")))));



CREATE POLICY "HRGA can update user departments" ON "public"."user_departments" FOR UPDATE USING ((EXISTS ( SELECT 1
   FROM "public"."profiles"
  WHERE (("profiles"."id" = "auth"."uid"()) AND ("profiles"."role" = 'hrga'::"text")))));



CREATE POLICY "HRGA can view all incoming stock" ON "public"."incoming_stock" FOR SELECT USING ((EXISTS ( SELECT 1
   FROM "public"."profiles"
  WHERE (("profiles"."id" = "auth"."uid"()) AND ("profiles"."role" = 'hrga'::"text")))));



CREATE POLICY "HRGA can view all incoming stock items" ON "public"."incoming_stock_items" FOR SELECT USING ((EXISTS ( SELECT 1
   FROM "public"."profiles"
  WHERE (("profiles"."id" = "auth"."uid"()) AND ("profiles"."role" = 'hrga'::"text")))));



CREATE POLICY "Items are viewable by everyone" ON "public"."items" FOR SELECT USING (true);



CREATE POLICY "Profiles are viewable by everyone" ON "public"."profiles" FOR SELECT USING (true);



CREATE POLICY "Request items are viewable by everyone" ON "public"."request_items" FOR SELECT USING (true);



CREATE POLICY "Supervisors and HRGA can update requests" ON "public"."requests" FOR UPDATE USING ((EXISTS ( SELECT 1
   FROM "public"."profiles"
  WHERE (("profiles"."id" = "auth"."uid"()) AND ("profiles"."role" = ANY (ARRAY['supervisor'::"text", 'hrga'::"text"]))))));



CREATE POLICY "System can create notifications" ON "public"."notifications" FOR INSERT WITH CHECK (true);



CREATE POLICY "User departments are viewable by everyone" ON "public"."user_departments" FOR SELECT USING (true);



CREATE POLICY "Users can create batches" ON "public"."pickup_batches" FOR INSERT WITH CHECK (true);



CREATE POLICY "Users can create request items" ON "public"."request_items" FOR INSERT WITH CHECK (true);



CREATE POLICY "Users can create requests" ON "public"."requests" FOR INSERT WITH CHECK (("auth"."uid"() = "requester_id"));



CREATE POLICY "Users can delete own subscriptions" ON "public"."push_subscriptions" FOR DELETE USING (("auth"."uid"() = "user_id"));



CREATE POLICY "Users can insert own subscriptions" ON "public"."push_subscriptions" FOR INSERT WITH CHECK (("auth"."uid"() = "user_id"));



CREATE POLICY "Users can update own notifications" ON "public"."notifications" FOR UPDATE USING (("auth"."uid"() = "user_id"));



CREATE POLICY "Users can update own profile" ON "public"."profiles" FOR UPDATE USING (("auth"."uid"() = "id")) WITH CHECK (("auth"."uid"() = "id"));



CREATE POLICY "Users can view own notifications" ON "public"."notifications" FOR SELECT USING (("auth"."uid"() = "user_id"));



CREATE POLICY "Users can view own subscriptions" ON "public"."push_subscriptions" FOR SELECT USING (("auth"."uid"() = "user_id"));



CREATE POLICY "Users can view requests" ON "public"."requests" FOR SELECT USING (true);



ALTER TABLE "public"."departments" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."incoming_stock" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."incoming_stock_items" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."items" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."notifications" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."pickup_batches" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."profiles" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."push_subscriptions" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."request_items" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."requests" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."user_departments" ENABLE ROW LEVEL SECURITY;




ALTER PUBLICATION "supabase_realtime" OWNER TO "postgres";






ALTER PUBLICATION "supabase_realtime" ADD TABLE ONLY "public"."notifications";



ALTER PUBLICATION "supabase_realtime" ADD TABLE ONLY "public"."request_items";



ALTER PUBLICATION "supabase_realtime" ADD TABLE ONLY "public"."requests";



GRANT USAGE ON SCHEMA "public" TO "postgres";
GRANT USAGE ON SCHEMA "public" TO "anon";
GRANT USAGE ON SCHEMA "public" TO "authenticated";
GRANT USAGE ON SCHEMA "public" TO "service_role";

























































































































































GRANT ALL ON FUNCTION "public"."delete_user_completely"("user_id" "uuid") TO "anon";
GRANT ALL ON FUNCTION "public"."delete_user_completely"("user_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."delete_user_completely"("user_id" "uuid") TO "service_role";



GRANT ALL ON FUNCTION "public"."get_next_doc_sequence"("p_dept_code" "text", "p_year" integer) TO "anon";
GRANT ALL ON FUNCTION "public"."get_next_doc_sequence"("p_dept_code" "text", "p_year" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_next_doc_sequence"("p_dept_code" "text", "p_year" integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."get_user_department_codes"("p_user_id" "uuid") TO "anon";
GRANT ALL ON FUNCTION "public"."get_user_department_codes"("p_user_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_user_department_codes"("p_user_id" "uuid") TO "service_role";



GRANT ALL ON FUNCTION "public"."handle_new_user"() TO "anon";
GRANT ALL ON FUNCTION "public"."handle_new_user"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."handle_new_user"() TO "service_role";



GRANT ALL ON FUNCTION "public"."is_supervisor_of_department"("p_user_id" "uuid", "p_dept_code" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."is_supervisor_of_department"("p_user_id" "uuid", "p_dept_code" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."is_supervisor_of_department"("p_user_id" "uuid", "p_dept_code" "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."revert_stock_on_incoming_delete"() TO "anon";
GRANT ALL ON FUNCTION "public"."revert_stock_on_incoming_delete"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."revert_stock_on_incoming_delete"() TO "service_role";



GRANT ALL ON FUNCTION "public"."update_push_subscriptions_updated_at"() TO "anon";
GRANT ALL ON FUNCTION "public"."update_push_subscriptions_updated_at"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."update_push_subscriptions_updated_at"() TO "service_role";



GRANT ALL ON FUNCTION "public"."update_stock_on_incoming"() TO "anon";
GRANT ALL ON FUNCTION "public"."update_stock_on_incoming"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."update_stock_on_incoming"() TO "service_role";


















GRANT ALL ON TABLE "public"."departments" TO "anon";
GRANT ALL ON TABLE "public"."departments" TO "authenticated";
GRANT ALL ON TABLE "public"."departments" TO "service_role";



GRANT ALL ON TABLE "public"."doc_sequences" TO "anon";
GRANT ALL ON TABLE "public"."doc_sequences" TO "authenticated";
GRANT ALL ON TABLE "public"."doc_sequences" TO "service_role";



GRANT ALL ON TABLE "public"."incoming_stock" TO "anon";
GRANT ALL ON TABLE "public"."incoming_stock" TO "authenticated";
GRANT ALL ON TABLE "public"."incoming_stock" TO "service_role";



GRANT ALL ON TABLE "public"."incoming_stock_items" TO "anon";
GRANT ALL ON TABLE "public"."incoming_stock_items" TO "authenticated";
GRANT ALL ON TABLE "public"."incoming_stock_items" TO "service_role";



GRANT ALL ON TABLE "public"."items" TO "anon";
GRANT ALL ON TABLE "public"."items" TO "authenticated";
GRANT ALL ON TABLE "public"."items" TO "service_role";



GRANT ALL ON TABLE "public"."notifications" TO "anon";
GRANT ALL ON TABLE "public"."notifications" TO "authenticated";
GRANT ALL ON TABLE "public"."notifications" TO "service_role";



GRANT ALL ON TABLE "public"."pickup_batches" TO "anon";
GRANT ALL ON TABLE "public"."pickup_batches" TO "authenticated";
GRANT ALL ON TABLE "public"."pickup_batches" TO "service_role";



GRANT ALL ON TABLE "public"."profiles" TO "anon";
GRANT ALL ON TABLE "public"."profiles" TO "authenticated";
GRANT ALL ON TABLE "public"."profiles" TO "service_role";



GRANT ALL ON TABLE "public"."push_subscriptions" TO "anon";
GRANT ALL ON TABLE "public"."push_subscriptions" TO "authenticated";
GRANT ALL ON TABLE "public"."push_subscriptions" TO "service_role";



GRANT ALL ON TABLE "public"."request_items" TO "anon";
GRANT ALL ON TABLE "public"."request_items" TO "authenticated";
GRANT ALL ON TABLE "public"."request_items" TO "service_role";



GRANT ALL ON TABLE "public"."requests" TO "anon";
GRANT ALL ON TABLE "public"."requests" TO "authenticated";
GRANT ALL ON TABLE "public"."requests" TO "service_role";



GRANT ALL ON TABLE "public"."user_departments" TO "anon";
GRANT ALL ON TABLE "public"."user_departments" TO "authenticated";
GRANT ALL ON TABLE "public"."user_departments" TO "service_role";









ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "anon";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "service_role";






ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "anon";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "service_role";






ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "anon";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "service_role";































