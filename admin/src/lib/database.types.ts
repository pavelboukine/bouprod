export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type Database = {

  "public": {
          Tables: {
            "capabilities": {
                  Row: {
                    "cover_asset_id": string | null,"created_at": string,"description_en": string | null,"description_fr": string | null,"display_order": number,"id": string,"placement": string,"published_at": string | null,"status": string,"title_en": string | null,"title_fr": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "cover_asset_id"?: string | null,"created_at"?: string,"description_en"?: string | null,"description_fr"?: string | null,"display_order"?: number,"id"?: string,"placement"?: string,"published_at"?: string | null,"status"?: string,"title_en"?: string | null,"title_fr"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "cover_asset_id"?: string | null,"created_at"?: string,"description_en"?: string | null,"description_fr"?: string | null,"display_order"?: number,"id"?: string,"placement"?: string,"published_at"?: string | null,"status"?: string,"title_en"?: string | null,"title_fr"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "capabilities_cover_asset_id_fkey"
      columns: ["cover_asset_id"]
isOneToOne: false
      referencedRelation: "media_assets"
      referencedColumns: ["id"]
    }
                  ]
                },"capability_projects": {
                  Row: {
                    "capability_id": string,"display_order": number,"project_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "capability_id": string,"display_order"?: number,"project_id": string
                  }
                  Update: {
                    "capability_id"?: string,"display_order"?: number,"project_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "capability_projects_capability_id_fkey"
      columns: ["capability_id"]
isOneToOne: false
      referencedRelation: "capabilities"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "capability_projects_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "projects"
      referencedColumns: ["id"]
    }
                  ]
                },"categories": {
                  Row: {
                    "created_at": string,"display_order": number,"id": string,"name_en": string,"name_fr": string,"slug": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"display_order"?: number,"id"?: string,"name_en": string,"name_fr": string,"slug": string,"updated_at"?: string
                  }
                  Update: {
                    "created_at"?: string,"display_order"?: number,"id"?: string,"name_en"?: string,"name_fr"?: string,"slug"?: string,"updated_at"?: string
                  }
                  Relationships: [

                  ]
                },"dj_sets": {
                  Row: {
                    "artist_name": string | null,"created_at": string,"description_en": string | null,"description_fr": string | null,"display_order": number,"genre": string | null,"id": string,"is_featured": boolean,"project_id": string | null,"published_at": string | null,"recording_date": string | null,"recording_location": string | null,"status": string,"thumbnail_asset_id": string | null,"title": string | null,"updated_at": string,"youtube_video_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "artist_name"?: string | null,"created_at"?: string,"description_en"?: string | null,"description_fr"?: string | null,"display_order"?: number,"genre"?: string | null,"id"?: string,"is_featured"?: boolean,"project_id"?: string | null,"published_at"?: string | null,"recording_date"?: string | null,"recording_location"?: string | null,"status"?: string,"thumbnail_asset_id"?: string | null,"title"?: string | null,"updated_at"?: string,"youtube_video_id"?: string | null
                  }
                  Update: {
                    "artist_name"?: string | null,"created_at"?: string,"description_en"?: string | null,"description_fr"?: string | null,"display_order"?: number,"genre"?: string | null,"id"?: string,"is_featured"?: boolean,"project_id"?: string | null,"published_at"?: string | null,"recording_date"?: string | null,"recording_location"?: string | null,"status"?: string,"thumbnail_asset_id"?: string | null,"title"?: string | null,"updated_at"?: string,"youtube_video_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "dj_sets_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "projects"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "dj_sets_thumbnail_asset_id_fkey"
      columns: ["thumbnail_asset_id"]
isOneToOne: false
      referencedRelation: "media_assets"
      referencedColumns: ["id"]
    }
                  ]
                },"event_series": {
                  Row: {
                    "created_at": string,"description_en": string | null,"description_fr": string | null,"display_order": number,"id": string,"slug": string,"status": string,"title_en": string | null,"title_fr": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"description_en"?: string | null,"description_fr"?: string | null,"display_order"?: number,"id"?: string,"slug": string,"status"?: string,"title_en"?: string | null,"title_fr"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "created_at"?: string,"description_en"?: string | null,"description_fr"?: string | null,"display_order"?: number,"id"?: string,"slug"?: string,"status"?: string,"title_en"?: string | null,"title_fr"?: string | null,"updated_at"?: string
                  }
                  Relationships: [

                  ]
                },"inquiries": {
                  Row: {
                    "attendance": number | null,"capability_context": Json | null,"created_at": string,"email": string,"event_date": string | null,"event_type": string | null,"first_name": string,"id": string,"inquiry_type": string,"internal_note": string | null,"language": string,"last_name": string,"message": string,"organization": string | null,"partner_name": string | null,"phone": string | null,"project_context": Json | null,"selected_capabilities": NonNullable<Json>,"source": string | null,"status": string,"updated_at": string,"venue": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "attendance"?: number | null,"capability_context"?: Json | null,"created_at"?: string,"email": string,"event_date"?: string | null,"event_type"?: string | null,"first_name": string,"id"?: string,"inquiry_type": string,"internal_note"?: string | null,"language": string,"last_name": string,"message": string,"organization"?: string | null,"partner_name"?: string | null,"phone"?: string | null,"project_context"?: Json | null,"selected_capabilities"?: NonNullable<Json>,"source"?: string | null,"status"?: string,"updated_at"?: string,"venue"?: string | null
                  }
                  Update: {
                    "attendance"?: number | null,"capability_context"?: Json | null,"created_at"?: string,"email"?: string,"event_date"?: string | null,"event_type"?: string | null,"first_name"?: string,"id"?: string,"inquiry_type"?: string,"internal_note"?: string | null,"language"?: string,"last_name"?: string,"message"?: string,"organization"?: string | null,"partner_name"?: string | null,"phone"?: string | null,"project_context"?: Json | null,"selected_capabilities"?: NonNullable<Json>,"source"?: string | null,"status"?: string,"updated_at"?: string,"venue"?: string | null
                  }
                  Relationships: [

                  ]
                },"inquiry_notifications": {
                  Row: {
                    "attempts": number,"created_at": string,"inquiry_id": string,"last_attempt_at": string | null,"last_error": string | null,"lease_expires_at": string | null,"lease_id": string | null,"next_attempt_at": string,"sent_at": string | null,"status": string
                  }
                  ComputedFields: never
                  Insert: {
                    "attempts"?: number,"created_at"?: string,"inquiry_id": string,"last_attempt_at"?: string | null,"last_error"?: string | null,"lease_expires_at"?: string | null,"lease_id"?: string | null,"next_attempt_at"?: string,"sent_at"?: string | null,"status"?: string
                  }
                  Update: {
                    "attempts"?: number,"created_at"?: string,"inquiry_id"?: string,"last_attempt_at"?: string | null,"last_error"?: string | null,"lease_expires_at"?: string | null,"lease_id"?: string | null,"next_attempt_at"?: string,"sent_at"?: string | null,"status"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "inquiry_notifications_inquiry_id_fkey"
      columns: ["inquiry_id"]
isOneToOne: true
      referencedRelation: "inquiries"
      referencedColumns: ["id"]
    }
                  ]
                },"media_assets": {
                  Row: {
                    "alt_text_en": string | null,"alt_text_fr": string | null,"created_at": string,"credits": string | null,"duration_seconds": number | null,"external_id": string | null,"file_size_bytes": number | null,"height": number | null,"id": string,"media_type": string,"mime_type": string | null,"object_path": string | null,"original_filename": string | null,"provider": string | null,"storage_bucket": string | null,"thumbnail_object_path": string | null,"thumbnail_size_bytes": number | null,"updated_at": string,"width": number | null
                  }
                  ComputedFields: never
                  Insert: {
                    "alt_text_en"?: string | null,"alt_text_fr"?: string | null,"created_at"?: string,"credits"?: string | null,"duration_seconds"?: number | null,"external_id"?: string | null,"file_size_bytes"?: number | null,"height"?: number | null,"id"?: string,"media_type": string,"mime_type"?: string | null,"object_path"?: string | null,"original_filename"?: string | null,"provider"?: string | null,"storage_bucket"?: string | null,"thumbnail_object_path"?: string | null,"thumbnail_size_bytes"?: number | null,"updated_at"?: string,"width"?: number | null
                  }
                  Update: {
                    "alt_text_en"?: string | null,"alt_text_fr"?: string | null,"created_at"?: string,"credits"?: string | null,"duration_seconds"?: number | null,"external_id"?: string | null,"file_size_bytes"?: number | null,"height"?: number | null,"id"?: string,"media_type"?: string,"mime_type"?: string | null,"object_path"?: string | null,"original_filename"?: string | null,"provider"?: string | null,"storage_bucket"?: string | null,"thumbnail_object_path"?: string | null,"thumbnail_size_bytes"?: number | null,"updated_at"?: string,"width"?: number | null
                  }
                  Relationships: [

                  ]
                },"organizations": {
                  Row: {
                    "created_at": string,"description_en": string | null,"description_fr": string | null,"featured_order": number | null,"id": string,"is_featured": boolean,"logo_asset_id": string | null,"name": string,"status": string,"updated_at": string,"website_url": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"description_en"?: string | null,"description_fr"?: string | null,"featured_order"?: number | null,"id"?: string,"is_featured"?: boolean,"logo_asset_id"?: string | null,"name": string,"status"?: string,"updated_at"?: string,"website_url"?: string | null
                  }
                  Update: {
                    "created_at"?: string,"description_en"?: string | null,"description_fr"?: string | null,"featured_order"?: number | null,"id"?: string,"is_featured"?: boolean,"logo_asset_id"?: string | null,"name"?: string,"status"?: string,"updated_at"?: string,"website_url"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "organizations_logo_asset_id_fkey"
      columns: ["logo_asset_id"]
isOneToOne: false
      referencedRelation: "media_assets"
      referencedColumns: ["id"]
    }
                  ]
                },"project_media": {
                  Row: {
                    "display_order": number,"media_asset_id": string,"placement": string,"project_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "display_order"?: number,"media_asset_id": string,"placement": string,"project_id": string
                  }
                  Update: {
                    "display_order"?: number,"media_asset_id"?: string,"placement"?: string,"project_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "project_media_media_asset_id_fkey"
      columns: ["media_asset_id"]
isOneToOne: false
      referencedRelation: "media_assets"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "project_media_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "projects"
      referencedColumns: ["id"]
    }
                  ]
                },"project_organizations": {
                  Row: {
                    "display_order": number,"organization_id": string,"project_id": string,"relationship": string
                  }
                  ComputedFields: never
                  Insert: {
                    "display_order"?: number,"organization_id": string,"project_id": string,"relationship": string
                  }
                  Update: {
                    "display_order"?: number,"organization_id"?: string,"project_id"?: string,"relationship"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "project_organizations_organization_id_fkey"
      columns: ["organization_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "project_organizations_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "projects"
      referencedColumns: ["id"]
    }
                  ]
                },"projects": {
                  Row: {
                    "attendance": number | null,"category_id": string | null,"created_at": string,"description_en": string | null,"description_fr": string | null,"display_order": number,"end_date": string | null,"event_date": string | null,"event_series_id": string | null,"featured_order": number | null,"id": string,"involvement_en": string | null,"involvement_fr": string | null,"is_featured": boolean,"location": string | null,"published_at": string | null,"slug": string | null,"status": string,"title_en": string | null,"title_fr": string | null,"updated_at": string,"venue": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "attendance"?: number | null,"category_id"?: string | null,"created_at"?: string,"description_en"?: string | null,"description_fr"?: string | null,"display_order"?: number,"end_date"?: string | null,"event_date"?: string | null,"event_series_id"?: string | null,"featured_order"?: number | null,"id"?: string,"involvement_en"?: string | null,"involvement_fr"?: string | null,"is_featured"?: boolean,"location"?: string | null,"published_at"?: string | null,"slug"?: string | null,"status"?: string,"title_en"?: string | null,"title_fr"?: string | null,"updated_at"?: string,"venue"?: string | null
                  }
                  Update: {
                    "attendance"?: number | null,"category_id"?: string | null,"created_at"?: string,"description_en"?: string | null,"description_fr"?: string | null,"display_order"?: number,"end_date"?: string | null,"event_date"?: string | null,"event_series_id"?: string | null,"featured_order"?: number | null,"id"?: string,"involvement_en"?: string | null,"involvement_fr"?: string | null,"is_featured"?: boolean,"location"?: string | null,"published_at"?: string | null,"slug"?: string | null,"status"?: string,"title_en"?: string | null,"title_fr"?: string | null,"updated_at"?: string,"venue"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "projects_category_id_fkey"
      columns: ["category_id"]
isOneToOne: false
      referencedRelation: "categories"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "projects_event_series_id_fkey"
      columns: ["event_series_id"]
isOneToOne: false
      referencedRelation: "event_series"
      referencedColumns: ["id"]
    }
                  ]
                },"team_members": {
                  Row: {
                    "created_at": string,"is_active": boolean,"role": string,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"is_active"?: boolean,"role": string,"updated_at"?: string,"user_id": string
                  }
                  Update: {
                    "created_at"?: string,"is_active"?: boolean,"role"?: string,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [

                  ]
                },"testimonials": {
                  Row: {
                    "created_at": string,"display_name": string | null,"display_order": number,"id": string,"is_featured": boolean,"organization_id": string | null,"original_language": string | null,"permission_to_publish": boolean,"placement": string,"project_id": string | null,"published_at": string | null,"quote_en": string | null,"quote_fr": string | null,"status": string,"subtitle_en": string | null,"subtitle_fr": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"display_name"?: string | null,"display_order"?: number,"id"?: string,"is_featured"?: boolean,"organization_id"?: string | null,"original_language"?: string | null,"permission_to_publish"?: boolean,"placement"?: string,"project_id"?: string | null,"published_at"?: string | null,"quote_en"?: string | null,"quote_fr"?: string | null,"status"?: string,"subtitle_en"?: string | null,"subtitle_fr"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "created_at"?: string,"display_name"?: string | null,"display_order"?: number,"id"?: string,"is_featured"?: boolean,"organization_id"?: string | null,"original_language"?: string | null,"permission_to_publish"?: boolean,"placement"?: string,"project_id"?: string | null,"published_at"?: string | null,"quote_en"?: string | null,"quote_fr"?: string | null,"status"?: string,"subtitle_en"?: string | null,"subtitle_fr"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "testimonials_organization_id_fkey"
      columns: ["organization_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "testimonials_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "projects"
      referencedColumns: ["id"]
    }
                  ]
                }
          }
          Views: {
            "public_testimonials": {
                  Row: {
                    "display_name": string | null,"display_order": number,"id": string,"is_featured": boolean,"organization_id": string | null,"original_language": string | null,"placement": string,"project_id": string | null,"quote_en": string | null,"quote_fr": string | null,"subtitle_en": string | null,"subtitle_fr": string | null
                  }
                  ComputedFields: never
                  Insert: {
                           "display_name"?: string | null,"display_order"?: number | null,"id"?: string | null,"is_featured"?: boolean | null,"organization_id"?: string | null,"original_language"?: string | null,"placement"?: string | null,"project_id"?: string | null,"quote_en"?: string | null,"quote_fr"?: string | null,"subtitle_en"?: string | null,"subtitle_fr"?: string | null
                         }
                        Update: {
                           "display_name"?: string | null,"display_order"?: number | null,"id"?: string | null,"is_featured"?: boolean | null,"organization_id"?: string | null,"original_language"?: string | null,"placement"?: string | null,"project_id"?: string | null,"quote_en"?: string | null,"quote_fr"?: string | null,"subtitle_en"?: string | null,"subtitle_fr"?: string | null
                         }
                        Relationships: [
                    {
      foreignKeyName: "testimonials_organization_id_fkey"
      columns: ["organization_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "testimonials_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "projects"
      referencedColumns: ["id"]
    }
                  ]
                }
          }
          Functions: {
            "admin_membership_role":
{ Args: Record<PropertyKey, never>; Returns: string
                           },
"admin_overview_counts":
{ Args: Record<PropertyKey, never>; Returns: {
              "failed_notifications": number,"media_assets": number,"new_inquiries": number,"pending_notifications": number,"project_drafts": number,"public_projects": number
            }[]
                           },
"cancel_team_invite":
{ Args: { "invitation": string }; Returns: undefined
                           },
"check_inquiry_receipt":
{ Args: { "fingerprint": string,"request_key": string }; Returns: string
                           },
"claim_inquiry_notification":
{ Args: { "manual"?: boolean,"target"?: string }; Returns: Json
                           },
"delete_inquiry":
{ Args: { "target": string,"version": string }; Returns: boolean
                           },
"finish_inquiry_notification":
{ Args: { "failure": string,"lease": string,"target": string }; Returns: boolean
                           },
"list_team_members":
{ Args: Record<PropertyKey, never>; Returns: {
              "email": string,"invited": boolean,"is_active": boolean,"name": string,"role": string,"updated_at": string,"user_id": string
            }[]
                           },
"media_library_stats":
{ Args: Record<PropertyKey, never>; Returns: {
              "images": number,"stored_bytes": number,"total": number,"videos": number
            }[]
                           },
"prune_inquiry_receipts":
{ Args: Record<PropertyKey, never>; Returns: undefined
                           },
"reserve_team_invite":
{ Args: { "address": string,"member_role": string }; Returns: Json
                           },
"save_capability_order":
{ Args: { "desired_order": (string)[],"expected_order": (string)[] }; Returns: undefined
                           },
"save_capability_projects":
{ Args: { "desired_order": (string)[],"expected_order": (string)[],"target_capability": string }; Returns: undefined
                           },
"save_dj_set_order":
{ Args: { "desired_order": (string)[],"expected_order": (string)[] }; Returns: undefined
                           },
"save_featured_organizations":
{ Args: { "desired_order": (string)[],"expected_order": (string)[] }; Returns: undefined
                           },
"save_featured_projects":
{ Args: { "desired_order": (string)[],"expected_order": (string)[] }; Returns: undefined
                           },
"save_project_media":
{ Args: { "cover"?: string,"expected_cover"?: string,"expected_gallery": (string)[],"gallery": (string)[],"target_project": string }; Returns: undefined
                           },
"save_project_organizations":
{ Args: { "desired_links": Json,"expected_links": Json,"target_project": string }; Returns: undefined
                           },
"save_testimonial_order":
{ Args: { "desired_order": (string)[],"expected_order": (string)[] }; Returns: undefined
                           },
"set_event_series_publication":
{ Args: { "expected_published_editions": number,"expected_updated_at": string,"next_status": string,"target_series": string }; Returns: {
              "created_at": string,
"description_en": string | null,
"description_fr": string | null,
"display_order": number,
"id": string,
"slug": string,
"status": string,
"title_en": string | null,
"title_fr": string | null,
"updated_at": string
            }
                          SetofOptions: {
        from: "*"
        to: "event_series"
        isOneToOne: true
        isSetofReturn: false
      } },
"submit_inquiry":
{ Args: { "fingerprint": string,"payload": Json,"request_key": string,"sender_fingerprint": string }; Returns: Json
                           }
          }
          Enums: {
            [_ in never]: never
          }
          CompositeTypes: {
            [_ in never]: never
          }
        }
}

type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
  ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
      Row: infer R
    }
    ? R
    : never
  : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Insert: infer I
    }
    ? I
    : never
  : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Update: infer U
    }
    ? U
    : never
  : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
  ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
  : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
  ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
  : never

export const Constants = {
  "public": {
          Enums: {

          }
        }
} as const
