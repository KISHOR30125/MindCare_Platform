'use client';

import React, { useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ShieldAlert } from 'lucide-react';
import { useApp } from '@/context/AppContext';

export function RoleGuard({
  allowedRoles,
  allowUnauthenticated = false,
  children,
}: {
  allowedRoles: ('patient' | 'doctor' | 'admin')[];
  allowUnauthenticated?: boolean;
  children: React.ReactNode;
}) {
  const { user, loadingUser, supabaseConfigured } = useApp();
  const router = useRouter();

  const unauthorized = Boolean(user && !allowedRoles.includes(user.role));

  useEffect(() => {
    if (!loadingUser && unauthorized && user) {
      const target =
        user.role === 'doctor'
          ? '/dashboard/doctor'
          : user.role === 'admin'
          ? '/dashboard/admin'
          : '/dashboard/patient';
      router.replace(target);
    }
  }, [loadingUser, unauthorized, user, router]);

  if (loadingUser) {
    return <div className="max-w-4xl mx-auto p-10 text-slate-500">Verifying access...</div>;
  }

  if (!allowUnauthenticated && supabaseConfigured && !user) {
    return (
      <div className="max-w-xl mx-auto px-4 py-16 text-center space-y-4">
        <h1 className="text-2xl font-bold">Sign in required</h1>
        <p className="text-sm text-slate-500">
          Please sign in with an authorized account to open this workspace.
        </p>
        <Link
          href="/auth/login"
          className="inline-block rounded-xl bg-brand-600 text-white px-5 py-2.5 text-sm font-semibold"
        >
          Sign In
        </Link>
      </div>
    );
  }

  if (unauthorized && user) {
    return (
      <div className="max-w-xl mx-auto px-4 py-16 text-center space-y-4">
        <ShieldAlert className="w-10 h-10 text-amber-500 mx-auto" />
        <h1 className="text-2xl font-bold">Access Restricted for Your Role</h1>
        <p className="text-sm text-slate-500">
          This workspace is restricted. Redirecting you to your {user.role} dashboard...
        </p>
      </div>
    );
  }

  return <>{children}</>;
}
