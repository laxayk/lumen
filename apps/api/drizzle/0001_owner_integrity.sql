ALTER TABLE "chunks" DROP CONSTRAINT "chunks_document_id_documents_id_fk";
--> statement-breakpoint
ALTER TABLE "message_citations" DROP CONSTRAINT "message_citations_message_id_messages_id_fk";
--> statement-breakpoint
ALTER TABLE "message_citations" DROP CONSTRAINT "message_citations_document_id_documents_id_fk";
--> statement-breakpoint
ALTER TABLE "messages" DROP CONSTRAINT "messages_conversation_id_conversations_id_fk";
--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_id_user_uq" UNIQUE("id","user_id");
--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_id_user_uq" UNIQUE("id","user_id");
--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_id_user_uq" UNIQUE("id","user_id");
--> statement-breakpoint
ALTER TABLE "chunks" ADD CONSTRAINT "chunks_document_owner_fk" FOREIGN KEY ("document_id","user_id") REFERENCES "public"."documents"("id","user_id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "message_citations" ADD CONSTRAINT "citations_message_owner_fk" FOREIGN KEY ("message_id","user_id") REFERENCES "public"."messages"("id","user_id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "message_citations" ADD CONSTRAINT "citations_document_owner_fk" FOREIGN KEY ("document_id","user_id") REFERENCES "public"."documents"("id","user_id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_conversation_owner_fk" FOREIGN KEY ("conversation_id","user_id") REFERENCES "public"."conversations"("id","user_id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE UNIQUE INDEX "documents_one_current_per_name_uq" ON "documents" USING btree ("user_id","name") WHERE "documents"."is_current";
