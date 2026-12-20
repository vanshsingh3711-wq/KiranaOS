-- Phase 6 (SAAS-011): Add ONLINE_ORDER document sequence type for storefront checkout
ALTER TYPE "SequenceDocType" ADD VALUE IF NOT EXISTS 'ONLINE_ORDER';
