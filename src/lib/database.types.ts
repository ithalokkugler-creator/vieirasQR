/**
 * ARQUIVO GERADO. Não edite à mão.
 * Gerado por `npm run db:types` (supabase/tests/helpers/generate-types.ts) a partir das migrações.
 * Com Docker, `npx supabase gen types typescript --local` produz o equivalente oficial.
 */

export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  public: {
    Tables: {
      audit_log: {
        Row: {
          action: string
          after: Json | null
          before: Json | null
          created_at: string
          entity: string
          entity_id: string | null
          id: string
          restaurant_id: string
          user_id: string | null
        }
        Insert: {
          action: string
          after?: Json | null
          before?: Json | null
          created_at?: string
          entity: string
          entity_id?: string | null
          id?: string
          restaurant_id: string
          user_id?: string | null
        }
        Update: {
          action?: string
          after?: Json | null
          before?: Json | null
          created_at?: string
          entity?: string
          entity_id?: string | null
          id?: string
          restaurant_id?: string
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "audit_log_restaurant_id_fkey"
            columns: ["restaurant_id"]
            isOneToOne: false
            referencedRelation: "restaurants"
            referencedColumns: ["id"]
          },
        ]
      }
      categories: {
        Row: {
          active: boolean
          archived_at: string | null
          created_at: string
          icon: string | null
          id: string
          name: string
          restaurant_id: string
          sort_order: number
          updated_at: string
        }
        Insert: {
          active?: boolean
          archived_at?: string | null
          created_at?: string
          icon?: string | null
          id?: string
          name: string
          restaurant_id: string
          sort_order?: number
          updated_at?: string
        }
        Update: {
          active?: boolean
          archived_at?: string | null
          created_at?: string
          icon?: string | null
          id?: string
          name?: string
          restaurant_id?: string
          sort_order?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "categories_restaurant_id_fkey"
            columns: ["restaurant_id"]
            isOneToOne: false
            referencedRelation: "restaurants"
            referencedColumns: ["id"]
          },
        ]
      }
      floor_areas: {
        Row: {
          created_at: string
          height: number
          id: string
          name: string
          restaurant_id: string
          sort_order: number
          updated_at: string
          width: number
        }
        Insert: {
          created_at?: string
          height?: number
          id?: string
          name: string
          restaurant_id: string
          sort_order?: number
          updated_at?: string
          width?: number
        }
        Update: {
          created_at?: string
          height?: number
          id?: string
          name?: string
          restaurant_id?: string
          sort_order?: number
          updated_at?: string
          width?: number
        }
        Relationships: [
          {
            foreignKeyName: "floor_areas_restaurant_id_fkey"
            columns: ["restaurant_id"]
            isOneToOne: false
            referencedRelation: "restaurants"
            referencedColumns: ["id"]
          },
        ]
      }
      floor_elements: {
        Row: {
          area_id: string
          created_at: string
          h: number
          id: string
          kind: Database["public"]["Enums"]["floor_element_kind"]
          label: string | null
          restaurant_id: string
          rotation: number
          updated_at: string
          w: number
          x: number
          y: number
        }
        Insert: {
          area_id: string
          created_at?: string
          h: number
          id?: string
          kind: Database["public"]["Enums"]["floor_element_kind"]
          label?: string | null
          restaurant_id: string
          rotation?: number
          updated_at?: string
          w: number
          x: number
          y: number
        }
        Update: {
          area_id?: string
          created_at?: string
          h?: number
          id?: string
          kind?: Database["public"]["Enums"]["floor_element_kind"]
          label?: string | null
          restaurant_id?: string
          rotation?: number
          updated_at?: string
          w?: number
          x?: number
          y?: number
        }
        Relationships: [
          {
            foreignKeyName: "floor_elements_area_id_restaurant_id_fkey"
            columns: ["area_id", "restaurant_id"]
            isOneToOne: false
            referencedRelation: "floor_areas"
            referencedColumns: ["id", "restaurant_id"]
          },
          {
            foreignKeyName: "floor_elements_restaurant_id_fkey"
            columns: ["restaurant_id"]
            isOneToOne: false
            referencedRelation: "restaurants"
            referencedColumns: ["id"]
          },
        ]
      }
      missing_item_reports: {
        Row: {
          client_id: string | null
          created_at: string
          id: string
          missing_quantity: number
          note: string | null
          order_id: string
          order_item_id: string
          reason: Database["public"]["Enums"]["missing_item_reason"]
          resolved_at: string | null
          resolved_by: string | null
          restaurant_id: string
          session_id: string
          status: Database["public"]["Enums"]["missing_item_status"]
          tab_id: string | null
          table_id: string
          updated_at: string
        }
        Insert: {
          client_id?: string | null
          created_at?: string
          id?: string
          missing_quantity: number
          note?: string | null
          order_id: string
          order_item_id: string
          reason?: Database["public"]["Enums"]["missing_item_reason"]
          resolved_at?: string | null
          resolved_by?: string | null
          restaurant_id: string
          session_id: string
          status?: Database["public"]["Enums"]["missing_item_status"]
          tab_id?: string | null
          table_id: string
          updated_at?: string
        }
        Update: {
          client_id?: string | null
          created_at?: string
          id?: string
          missing_quantity?: number
          note?: string | null
          order_id?: string
          order_item_id?: string
          reason?: Database["public"]["Enums"]["missing_item_reason"]
          resolved_at?: string | null
          resolved_by?: string | null
          restaurant_id?: string
          session_id?: string
          status?: Database["public"]["Enums"]["missing_item_status"]
          tab_id?: string | null
          table_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "missing_item_reports_order_id_restaurant_id_fkey"
            columns: ["order_id", "restaurant_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id", "restaurant_id"]
          },
          {
            foreignKeyName: "missing_item_reports_order_item_id_order_id_restaurant_id_fkey"
            columns: ["order_item_id", "order_id", "restaurant_id"]
            isOneToOne: false
            referencedRelation: "order_items"
            referencedColumns: ["id", "order_id", "restaurant_id"]
          },
          {
            foreignKeyName: "missing_item_reports_resolved_by_restaurant_id_fkey"
            columns: ["resolved_by", "restaurant_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id", "restaurant_id"]
          },
          {
            foreignKeyName: "missing_item_reports_restaurant_id_fkey"
            columns: ["restaurant_id"]
            isOneToOne: false
            referencedRelation: "restaurants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "missing_item_reports_session_id_table_id_restaurant_id_fkey"
            columns: ["session_id", "table_id", "restaurant_id"]
            isOneToOne: false
            referencedRelation: "table_sessions"
            referencedColumns: ["id", "table_id", "restaurant_id"]
          },
          {
            foreignKeyName: "missing_item_reports_tab_id_session_id_restaurant_id_fkey"
            columns: ["tab_id", "session_id", "restaurant_id"]
            isOneToOne: false
            referencedRelation: "session_tabs"
            referencedColumns: ["id", "session_id", "restaurant_id"]
          },
          {
            foreignKeyName: "missing_item_reports_table_id_restaurant_id_fkey"
            columns: ["table_id", "restaurant_id"]
            isOneToOne: false
            referencedRelation: "tables"
            referencedColumns: ["id", "restaurant_id"]
          },
        ]
      }
      order_items: {
        Row: {
          created_at: string
          id: string
          note: string | null
          order_id: string
          product_id: string
          product_name: string
          quantity: number
          restaurant_id: string
          unit_price_cents: number
        }
        Insert: {
          created_at?: string
          id?: string
          note?: string | null
          order_id: string
          product_id: string
          product_name: string
          quantity: number
          restaurant_id: string
          unit_price_cents: number
        }
        Update: {
          created_at?: string
          id?: string
          note?: string | null
          order_id?: string
          product_id?: string
          product_name?: string
          quantity?: number
          restaurant_id?: string
          unit_price_cents?: number
        }
        Relationships: [
          {
            foreignKeyName: "order_items_order_id_restaurant_id_fkey"
            columns: ["order_id", "restaurant_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id", "restaurant_id"]
          },
          {
            foreignKeyName: "order_items_product_id_restaurant_id_fkey"
            columns: ["product_id", "restaurant_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id", "restaurant_id"]
          },
          {
            foreignKeyName: "order_items_restaurant_id_fkey"
            columns: ["restaurant_id"]
            isOneToOne: false
            referencedRelation: "restaurants"
            referencedColumns: ["id"]
          },
        ]
      }
      orders: {
        Row: {
          accepted_at: string | null
          business_day: string
          cancel_reason: string | null
          cancelled_at: string | null
          cancelled_by: Database["public"]["Enums"]["order_cancelled_by"] | null
          client_id: string | null
          created_at: string
          daily_number: number
          delivered_at: string | null
          handled_by: string | null
          id: string
          idempotency_key: string
          note: string | null
          public_id: string
          restaurant_id: string
          seen_at: string | null
          session_id: string
          source: Database["public"]["Enums"]["order_source"]
          status: Database["public"]["Enums"]["order_status"]
          tab_id: string | null
          table_id: string
          total_cents: number
          updated_at: string
        }
        Insert: {
          accepted_at?: string | null
          business_day: string
          cancel_reason?: string | null
          cancelled_at?: string | null
          cancelled_by?: Database["public"]["Enums"]["order_cancelled_by"] | null
          client_id?: string | null
          created_at?: string
          daily_number: number
          delivered_at?: string | null
          handled_by?: string | null
          id?: string
          idempotency_key: string
          note?: string | null
          public_id?: string
          restaurant_id: string
          seen_at?: string | null
          session_id: string
          source?: Database["public"]["Enums"]["order_source"]
          status?: Database["public"]["Enums"]["order_status"]
          tab_id?: string | null
          table_id: string
          total_cents: number
          updated_at?: string
        }
        Update: {
          accepted_at?: string | null
          business_day?: string
          cancel_reason?: string | null
          cancelled_at?: string | null
          cancelled_by?: Database["public"]["Enums"]["order_cancelled_by"] | null
          client_id?: string | null
          created_at?: string
          daily_number?: number
          delivered_at?: string | null
          handled_by?: string | null
          id?: string
          idempotency_key?: string
          note?: string | null
          public_id?: string
          restaurant_id?: string
          seen_at?: string | null
          session_id?: string
          source?: Database["public"]["Enums"]["order_source"]
          status?: Database["public"]["Enums"]["order_status"]
          tab_id?: string | null
          table_id?: string
          total_cents?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "orders_handled_by_restaurant_id_fkey"
            columns: ["handled_by", "restaurant_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id", "restaurant_id"]
          },
          {
            foreignKeyName: "orders_restaurant_id_fkey"
            columns: ["restaurant_id"]
            isOneToOne: false
            referencedRelation: "restaurants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "orders_session_id_table_id_restaurant_id_fkey"
            columns: ["session_id", "table_id", "restaurant_id"]
            isOneToOne: false
            referencedRelation: "table_sessions"
            referencedColumns: ["id", "table_id", "restaurant_id"]
          },
          {
            foreignKeyName: "orders_tab_fk"
            columns: ["tab_id", "session_id", "restaurant_id"]
            isOneToOne: false
            referencedRelation: "session_tabs"
            referencedColumns: ["id", "session_id", "restaurant_id"]
          },
          {
            foreignKeyName: "orders_table_id_restaurant_id_fkey"
            columns: ["table_id", "restaurant_id"]
            isOneToOne: false
            referencedRelation: "tables"
            referencedColumns: ["id", "restaurant_id"]
          },
        ]
      }
      products: {
        Row: {
          archived_at: string | null
          category_id: string
          created_at: string
          description: string | null
          id: string
          image_credit: string | null
          image_full_path: string | null
          image_source_url: string | null
          image_thumb_path: string | null
          is_alcoholic: boolean
          is_available: boolean
          is_featured: boolean
          name: string
          price_cents: number
          restaurant_id: string
          sort_order: number
          updated_at: string
        }
        Insert: {
          archived_at?: string | null
          category_id: string
          created_at?: string
          description?: string | null
          id?: string
          image_credit?: string | null
          image_full_path?: string | null
          image_source_url?: string | null
          image_thumb_path?: string | null
          is_alcoholic?: boolean
          is_available?: boolean
          is_featured?: boolean
          name: string
          price_cents: number
          restaurant_id: string
          sort_order?: number
          updated_at?: string
        }
        Update: {
          archived_at?: string | null
          category_id?: string
          created_at?: string
          description?: string | null
          id?: string
          image_credit?: string | null
          image_full_path?: string | null
          image_source_url?: string | null
          image_thumb_path?: string | null
          is_alcoholic?: boolean
          is_available?: boolean
          is_featured?: boolean
          name?: string
          price_cents?: number
          restaurant_id?: string
          sort_order?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "products_category_id_restaurant_id_fkey"
            columns: ["category_id", "restaurant_id"]
            isOneToOne: false
            referencedRelation: "categories"
            referencedColumns: ["id", "restaurant_id"]
          },
          {
            foreignKeyName: "products_restaurant_id_fkey"
            columns: ["restaurant_id"]
            isOneToOne: false
            referencedRelation: "restaurants"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          active: boolean
          created_at: string
          full_name: string
          id: string
          restaurant_id: string
          role: Database["public"]["Enums"]["user_role"]
          updated_at: string
        }
        Insert: {
          active?: boolean
          created_at?: string
          full_name: string
          id: string
          restaurant_id: string
          role: Database["public"]["Enums"]["user_role"]
          updated_at?: string
        }
        Update: {
          active?: boolean
          created_at?: string
          full_name?: string
          id?: string
          restaurant_id?: string
          role?: Database["public"]["Enums"]["user_role"]
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "profiles_restaurant_id_fkey"
            columns: ["restaurant_id"]
            isOneToOne: false
            referencedRelation: "restaurants"
            referencedColumns: ["id"]
          },
        ]
      }
      restaurants: {
        Row: {
          accent_color: string | null
          business_day_cutoff: string
          created_at: string
          id: string
          late_after_s: number
          logo_path: string | null
          name: string
          notice_active: boolean
          notice_text: string | null
          opening_hours: Json | null
          ordering_enabled: boolean
          ordering_paused_until: string | null
          panel_last_seen_at: string | null
          panel_last_seen_by_role: Database["public"]["Enums"]["user_role"] | null
          require_live_panel: boolean
          service_fee_percent: number
          simple_mode: boolean
          slug: string
          staff_can_manage_menu: boolean
          staff_can_manage_tables_qr: boolean
          staff_menu_access_until: string | null
          staff_tables_qr_access_until: string | null
          timezone: string
          updated_at: string
          warn_after_s: number
        }
        Insert: {
          accent_color?: string | null
          business_day_cutoff?: string
          created_at?: string
          id?: string
          late_after_s?: number
          logo_path?: string | null
          name: string
          notice_active?: boolean
          notice_text?: string | null
          opening_hours?: Json | null
          ordering_enabled?: boolean
          ordering_paused_until?: string | null
          panel_last_seen_at?: string | null
          panel_last_seen_by_role?: Database["public"]["Enums"]["user_role"] | null
          require_live_panel?: boolean
          service_fee_percent?: number
          simple_mode?: boolean
          slug: string
          staff_can_manage_menu?: boolean
          staff_can_manage_tables_qr?: boolean
          staff_menu_access_until?: string | null
          staff_tables_qr_access_until?: string | null
          timezone?: string
          updated_at?: string
          warn_after_s?: number
        }
        Update: {
          accent_color?: string | null
          business_day_cutoff?: string
          created_at?: string
          id?: string
          late_after_s?: number
          logo_path?: string | null
          name?: string
          notice_active?: boolean
          notice_text?: string | null
          opening_hours?: Json | null
          ordering_enabled?: boolean
          ordering_paused_until?: string | null
          panel_last_seen_at?: string | null
          panel_last_seen_by_role?: Database["public"]["Enums"]["user_role"] | null
          require_live_panel?: boolean
          service_fee_percent?: number
          simple_mode?: boolean
          slug?: string
          staff_can_manage_menu?: boolean
          staff_can_manage_tables_qr?: boolean
          staff_menu_access_until?: string | null
          staff_tables_qr_access_until?: string | null
          timezone?: string
          updated_at?: string
          warn_after_s?: number
        }
        Relationships: []
      }
      service_calls: {
        Row: {
          client_id: string | null
          created_at: string
          id: string
          kind: Database["public"]["Enums"]["service_call_kind"]
          resolved_at: string | null
          resolved_by: string | null
          restaurant_id: string
          session_id: string | null
          status: Database["public"]["Enums"]["service_call_status"]
          tab_id: string | null
          table_id: string
          updated_at: string
        }
        Insert: {
          client_id?: string | null
          created_at?: string
          id?: string
          kind: Database["public"]["Enums"]["service_call_kind"]
          resolved_at?: string | null
          resolved_by?: string | null
          restaurant_id: string
          session_id?: string | null
          status?: Database["public"]["Enums"]["service_call_status"]
          tab_id?: string | null
          table_id: string
          updated_at?: string
        }
        Update: {
          client_id?: string | null
          created_at?: string
          id?: string
          kind?: Database["public"]["Enums"]["service_call_kind"]
          resolved_at?: string | null
          resolved_by?: string | null
          restaurant_id?: string
          session_id?: string | null
          status?: Database["public"]["Enums"]["service_call_status"]
          tab_id?: string | null
          table_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "service_calls_resolved_by_restaurant_id_fkey"
            columns: ["resolved_by", "restaurant_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id", "restaurant_id"]
          },
          {
            foreignKeyName: "service_calls_restaurant_id_fkey"
            columns: ["restaurant_id"]
            isOneToOne: false
            referencedRelation: "restaurants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "service_calls_session_id_table_id_restaurant_id_fkey"
            columns: ["session_id", "table_id", "restaurant_id"]
            isOneToOne: false
            referencedRelation: "table_sessions"
            referencedColumns: ["id", "table_id", "restaurant_id"]
          },
          {
            foreignKeyName: "service_calls_tab_fk"
            columns: ["tab_id", "session_id", "restaurant_id"]
            isOneToOne: false
            referencedRelation: "session_tabs"
            referencedColumns: ["id", "session_id", "restaurant_id"]
          },
          {
            foreignKeyName: "service_calls_table_id_restaurant_id_fkey"
            columns: ["table_id", "restaurant_id"]
            isOneToOne: false
            referencedRelation: "tables"
            referencedColumns: ["id", "restaurant_id"]
          },
        ]
      }
      session_tabs: {
        Row: {
          client_id: string | null
          closed_at: string | null
          closed_by: string | null
          created_at: string
          id: string
          label: string | null
          opened_at: string
          restaurant_id: string
          session_id: string
          tab_number: number
          table_id: string
          updated_at: string
        }
        Insert: {
          client_id?: string | null
          closed_at?: string | null
          closed_by?: string | null
          created_at?: string
          id?: string
          label?: string | null
          opened_at?: string
          restaurant_id: string
          session_id: string
          tab_number: number
          table_id: string
          updated_at?: string
        }
        Update: {
          client_id?: string | null
          closed_at?: string | null
          closed_by?: string | null
          created_at?: string
          id?: string
          label?: string | null
          opened_at?: string
          restaurant_id?: string
          session_id?: string
          tab_number?: number
          table_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "session_tabs_closed_by_restaurant_id_fkey"
            columns: ["closed_by", "restaurant_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id", "restaurant_id"]
          },
          {
            foreignKeyName: "session_tabs_restaurant_id_fkey"
            columns: ["restaurant_id"]
            isOneToOne: false
            referencedRelation: "restaurants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "session_tabs_session_id_table_id_restaurant_id_fkey"
            columns: ["session_id", "table_id", "restaurant_id"]
            isOneToOne: false
            referencedRelation: "table_sessions"
            referencedColumns: ["id", "table_id", "restaurant_id"]
          },
          {
            foreignKeyName: "session_tabs_table_id_restaurant_id_fkey"
            columns: ["table_id", "restaurant_id"]
            isOneToOne: false
            referencedRelation: "tables"
            referencedColumns: ["id", "restaurant_id"]
          },
        ]
      }
      table_sessions: {
        Row: {
          closed_at: string | null
          closed_by: string | null
          created_at: string
          id: string
          opened_at: string
          restaurant_id: string
          table_id: string
          updated_at: string
        }
        Insert: {
          closed_at?: string | null
          closed_by?: string | null
          created_at?: string
          id?: string
          opened_at?: string
          restaurant_id: string
          table_id: string
          updated_at?: string
        }
        Update: {
          closed_at?: string | null
          closed_by?: string | null
          created_at?: string
          id?: string
          opened_at?: string
          restaurant_id?: string
          table_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "table_sessions_closed_by_restaurant_id_fkey"
            columns: ["closed_by", "restaurant_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id", "restaurant_id"]
          },
          {
            foreignKeyName: "table_sessions_restaurant_id_fkey"
            columns: ["restaurant_id"]
            isOneToOne: false
            referencedRelation: "restaurants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "table_sessions_table_id_restaurant_id_fkey"
            columns: ["table_id", "restaurant_id"]
            isOneToOne: false
            referencedRelation: "tables"
            referencedColumns: ["id", "restaurant_id"]
          },
        ]
      }
      tables: {
        Row: {
          active: boolean
          area_id: string | null
          created_at: string
          h: number
          id: string
          is_technical: boolean
          number: number
          ordering_blocked: boolean
          qr_token: string
          restaurant_id: string
          rotation: number
          seats: number
          shape: Database["public"]["Enums"]["table_shape"]
          updated_at: string
          w: number
          x: number
          y: number
        }
        Insert: {
          active?: boolean
          area_id?: string | null
          created_at?: string
          h: number
          id?: string
          is_technical?: boolean
          number: number
          ordering_blocked?: boolean
          qr_token?: string
          restaurant_id: string
          rotation?: number
          seats?: number
          shape?: Database["public"]["Enums"]["table_shape"]
          updated_at?: string
          w: number
          x: number
          y: number
        }
        Update: {
          active?: boolean
          area_id?: string | null
          created_at?: string
          h?: number
          id?: string
          is_technical?: boolean
          number?: number
          ordering_blocked?: boolean
          qr_token?: string
          restaurant_id?: string
          rotation?: number
          seats?: number
          shape?: Database["public"]["Enums"]["table_shape"]
          updated_at?: string
          w?: number
          x?: number
          y?: number
        }
        Relationships: [
          {
            foreignKeyName: "tables_area_id_restaurant_id_fkey"
            columns: ["area_id", "restaurant_id"]
            isOneToOne: false
            referencedRelation: "floor_areas"
            referencedColumns: ["id", "restaurant_id"]
          },
          {
            foreignKeyName: "tables_restaurant_id_fkey"
            columns: ["restaurant_id"]
            isOneToOne: false
            referencedRelation: "restaurants"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: { [_ in never]: never }
    Functions: {
      advance_order: {
        Args: { p_public_id: string; p_expected_status?: Database["public"]["Enums"]["order_status"] }
        Returns: Json
      }
      archive_category: {
        Args: { p_id: string }
        Returns: Json
      }
      archive_product: {
        Args: { p_id: string }
        Returns: Json
      }
      business_day: {
        Args: { ts: string; restaurant_id: string }
        Returns: string
      }
      cancel_order_by_client: {
        Args: { p_public_id: string; p_client_id: string }
        Returns: Json
      }
      close_table_session: {
        Args: { p_table_id: string; p_force?: boolean }
        Returns: Json
      }
      close_table_tab: {
        Args: { p_tab_id: string; p_force?: boolean }
        Returns: Json
      }
      create_category: {
        Args: { p_name: string; p_icon?: string }
        Returns: Json
      }
      create_manual_tab: {
        Args: { p_table_id: string; p_label?: string }
        Returns: Json
      }
      create_product: {
        Args: { p_category_id: string; p_name: string; p_description: string; p_price_cents: number; p_is_alcoholic?: boolean; p_is_featured?: boolean; p_is_available?: boolean; p_image_credit?: string; p_image_source_url?: string }
        Returns: Json
      }
      create_service_call: {
        Args: { p_token: string; p_client_id: string; p_kind: Database["public"]["Enums"]["service_call_kind"] }
        Returns: Json
      }
      create_table: {
        Args: { p_seats?: number; p_shape?: Database["public"]["Enums"]["table_shape"] }
        Returns: Json
      }
      create_team_member: {
        Args: { p_user_id: string; p_full_name: string; p_role: Database["public"]["Enums"]["user_role"] }
        Returns: Json
      }
      create_test_order: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      get_menu: {
        Args: { p_restaurant_id: string }
        Returns: Json
      }
      get_order_status: {
        Args: { p_public_id: string }
        Returns: Json
      }
      get_panel_snapshot: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      get_table_by_token: {
        Args: { p_token: string }
        Returns: Json
      }
      get_table_client_history: {
        Args: { p_token: string; p_client_id?: string }
        Returns: Json
      }
      get_team_member: {
        Args: { p_id: string }
        Returns: Json
      }
      list_team: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      mark_order_seen: {
        Args: { p_public_id: string }
        Returns: Json
      }
      merge_table_tabs: {
        Args: { p_source_tab_id: string; p_target_tab_id: string }
        Returns: Json
      }
      place_order: {
        Args: { p_token: string; p_client_id: string; p_idempotency_key: string; p_items: Json; p_note?: string }
        Returns: Json
      }
      record_panel_heartbeat: {
        Args: { p_as_counter?: boolean }
        Returns: Json
      }
      regenerate_table_token: {
        Args: { p_table_id: string }
        Returns: Json
      }
      rename_table_tab: {
        Args: { p_tab_id: string; p_label: string }
        Returns: Json
      }
      reorder_categories: {
        Args: { p_ids: unknown }
        Returns: Json
      }
      reorder_products: {
        Args: { p_category_id: string; p_ids: unknown }
        Returns: Json
      }
      report_missing_items: {
        Args: { p_token: string; p_client_id: string; p_order_public_id: string; p_items: Json; p_reason?: Database["public"]["Enums"]["missing_item_reason"]; p_note?: string }
        Returns: Json
      }
      resolve_missing_item_report: {
        Args: { p_report_id: string }
        Returns: Json
      }
      resolve_service_call: {
        Args: { p_call_id: string }
        Returns: Json
      }
      set_client_tab_label: {
        Args: { p_token: string; p_client_id: string; p_label: string }
        Returns: Json
      }
      set_notice: {
        Args: { p_text: string; p_active: boolean }
        Returns: Json
      }
      set_opening_hours: {
        Args: { p_hours: Json }
        Returns: Json
      }
      set_ordering_enabled: {
        Args: { p_enabled: boolean }
        Returns: Json
      }
      set_ordering_paused: {
        Args: { p_minutes: number }
        Returns: Json
      }
      set_product_available: {
        Args: { p_id: string; p_available: boolean }
        Returns: Json
      }
      set_product_image: {
        Args: { p_product_id: string; p_thumb_path: string; p_full_path: string }
        Returns: Json
      }
      set_staff_delegation: {
        Args: { p_area: string; p_enabled: boolean; p_duration_minutes?: number }
        Returns: Json
      }
      set_table_active: {
        Args: { p_table_id: string; p_active: boolean }
        Returns: Json
      }
      set_table_ordering_blocked: {
        Args: { p_table_id: string; p_blocked: boolean }
        Returns: Json
      }
      set_team_member_active: {
        Args: { p_id: string; p_active: boolean }
        Returns: Json
      }
      set_team_member_role: {
        Args: { p_id: string; p_role: Database["public"]["Enums"]["user_role"] }
        Returns: Json
      }
      staff_cancel_order: {
        Args: { p_public_id: string; p_reason: string; p_note?: string }
        Returns: Json
      }
      staff_place_order: {
        Args: { p_table_id: string; p_items: Json; p_note: string; p_idempotency_key: string; p_tab_id?: string }
        Returns: Json
      }
      staff_update_order_items: {
        Args: { p_public_id: string; p_items: Json; p_reason: string }
        Returns: Json
      }
      stats_export: {
        Args: { p_from: string; p_to: string }
        Returns: Json
      }
      stats_report: {
        Args: { p_from: string; p_to: string }
        Returns: Json
      }
      undo_delivery: {
        Args: { p_public_id: string }
        Returns: Json
      }
      update_category: {
        Args: { p_id: string; p_name: string; p_icon?: string }
        Returns: Json
      }
      update_product: {
        Args: { p_id: string; p_category_id: string; p_name: string; p_description: string; p_price_cents: number; p_is_alcoholic: boolean; p_is_featured: boolean; p_is_available: boolean; p_image_credit?: string; p_image_source_url?: string }
        Returns: Json
      }
      update_restaurant_settings: {
        Args: { p_name: string; p_business_day_cutoff: string; p_warn_after_s: number; p_late_after_s: number; p_simple_mode: boolean }
        Returns: Json
      }
      update_table_seats: {
        Args: { p_table_id: string; p_seats: number }
        Returns: Json
      }
    }
    Enums: {
      floor_element_kind:
        | "counter"
        | "entrance"
        | "restroom"
        | "kitchen"
        | "wall"
        | "label"
      missing_item_reason:
        | "missing"
        | "wrong_item"
      missing_item_status:
        | "open"
        | "resolved"
      order_cancelled_by:
        | "client"
        | "staff"
      order_source:
        | "qr"
        | "staff"
        | "test"
      order_status:
        | "pending"
        | "preparing"
        | "delivered"
        | "cancelled"
      service_call_kind:
        | "waiter"
        | "bill"
      service_call_status:
        | "open"
        | "done"
      table_shape:
        | "round"
        | "square"
        | "rect"
      user_role:
        | "owner"
        | "staff"
    }
    CompositeTypes: { [_ in never]: never }
  }
}

type DefaultSchema = Database[Extract<keyof Database, "public">]

export type Tables<
  TableName extends keyof DefaultSchema["Tables"],
> = DefaultSchema["Tables"][TableName]["Row"]

export type TablesInsert<
  TableName extends keyof DefaultSchema["Tables"],
> = DefaultSchema["Tables"][TableName]["Insert"]

export type TablesUpdate<
  TableName extends keyof DefaultSchema["Tables"],
> = DefaultSchema["Tables"][TableName]["Update"]

export type Enums<
  EnumName extends keyof DefaultSchema["Enums"],
> = DefaultSchema["Enums"][EnumName]

export const Constants = {
  public: {
    Enums: {
      floor_element_kind: ["counter", "entrance", "restroom", "kitchen", "wall", "label"],
      missing_item_reason: ["missing", "wrong_item"],
      missing_item_status: ["open", "resolved"],
      order_cancelled_by: ["client", "staff"],
      order_source: ["qr", "staff", "test"],
      order_status: ["pending", "preparing", "delivered", "cancelled"],
      service_call_kind: ["waiter", "bill"],
      service_call_status: ["open", "done"],
      table_shape: ["round", "square", "rect"],
      user_role: ["owner", "staff"],
    },
  },
} as const
