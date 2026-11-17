-- ============================================================
-- ADD OPERATOR FIELDS TO tasks AND motion_tasks (IF NOT EXISTS)
-- ============================================================

DO $$
BEGIN
    -- 1. Tasks Table
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns 
        WHERE table_schema = 'public' AND table_name = 'tasks' AND column_name = 'operator_status'
    ) THEN
        ALTER TABLE public.tasks ADD COLUMN operator_status VARCHAR(50) DEFAULT 'READY';
        COMMENT ON COLUMN public.tasks.operator_status IS 'Status for operator live stream pipeline: READY, IN_USE, USED';
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns 
        WHERE table_schema = 'public' AND table_name = 'tasks' AND column_name = 'used_at'
    ) THEN
        ALTER TABLE public.tasks ADD COLUMN used_at TIMESTAMPTZ DEFAULT NULL;
        COMMENT ON COLUMN public.tasks.used_at IS 'Timestamp when the task asset was used by operator';
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns 
        WHERE table_schema = 'public' AND table_name = 'tasks' AND column_name = 'used_by'
    ) THEN
        ALTER TABLE public.tasks ADD COLUMN used_by UUID REFERENCES public.users(id) ON DELETE SET NULL;
        COMMENT ON COLUMN public.tasks.used_by IS 'Operator user ID who used the asset';
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns 
        WHERE table_schema = 'public' AND table_name = 'tasks' AND column_name = 'usage_notes'
    ) THEN
        ALTER TABLE public.tasks ADD COLUMN usage_notes TEXT DEFAULT NULL;
        COMMENT ON COLUMN public.tasks.usage_notes IS 'Notes or live broadcast session details';
    END IF;

    -- 2. Motion Tasks Table
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns 
        WHERE table_schema = 'public' AND table_name = 'motion_tasks' AND column_name = 'operator_id'
    ) THEN
        ALTER TABLE public.motion_tasks ADD COLUMN operator_id UUID REFERENCES public.users(id) ON DELETE SET NULL;
        COMMENT ON COLUMN public.motion_tasks.operator_id IS 'Operator user ID assigned to motion task';
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns 
        WHERE table_schema = 'public' AND table_name = 'motion_tasks' AND column_name = 'operator_status'
    ) THEN
        ALTER TABLE public.motion_tasks ADD COLUMN operator_status VARCHAR(50) DEFAULT 'READY';
        COMMENT ON COLUMN public.motion_tasks.operator_status IS 'Status for operator live stream pipeline: READY, IN_USE, USED';
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns 
        WHERE table_schema = 'public' AND table_name = 'motion_tasks' AND column_name = 'used_at'
    ) THEN
        ALTER TABLE public.motion_tasks ADD COLUMN used_at TIMESTAMPTZ DEFAULT NULL;
        COMMENT ON COLUMN public.motion_tasks.used_at IS 'Timestamp when the motion asset was used by operator';
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns 
        WHERE table_schema = 'public' AND table_name = 'motion_tasks' AND column_name = 'used_by'
    ) THEN
        ALTER TABLE public.motion_tasks ADD COLUMN used_by UUID REFERENCES public.users(id) ON DELETE SET NULL;
        COMMENT ON COLUMN public.motion_tasks.used_by IS 'Operator user ID who used the asset';
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns 
        WHERE table_schema = 'public' AND table_name = 'motion_tasks' AND column_name = 'usage_notes'
    ) THEN
        ALTER TABLE public.motion_tasks ADD COLUMN usage_notes TEXT DEFAULT NULL;
        COMMENT ON COLUMN public.motion_tasks.usage_notes IS 'Notes or live broadcast session details';
    END IF;
END $$;

