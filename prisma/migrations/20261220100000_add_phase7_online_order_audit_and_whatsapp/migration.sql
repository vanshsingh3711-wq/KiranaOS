-- Phase 7 (SAAS-012 & SAAS-013): Online order audit action & WhatsApp notification channel
ALTER TYPE "AuditAction" ADD VALUE IF NOT EXISTS 'ONLINE_ORDER_UPDATED';
ALTER TYPE "WhatsAppChannelType" ADD VALUE IF NOT EXISTS 'ORDER_UPDATE';
