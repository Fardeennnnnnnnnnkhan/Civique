'use client';

import React, { useState, useMemo } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { FiEye, FiEyeOff, FiCheck, FiAlertCircle, FiArrowRight, FiUser, FiMail, FiLock } from 'react-icons/fi';
import { ReportArt } from '../../components/ui/art';
import { PENDING_EMAIL_KEY, apiFetch } from '../../lib/api/client';

export default function SignUpPage() {
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const router = useRouter();

  const strength = useMemo(() => {
    let score = 0;
    if (password.length >= 8) score++;
    if (/[A-Z]/.test(password)) score++;
    if (/[0-9]/.test(password) || /[^A-Za-z0-9]/.test(password)) score++;
    if (score <= 1) return { text: 'Weak', level: 1, color: 'bg-rose-500' };
    if (score === 2) return { text: 'Medium', level: 2, color: 'bg-amber-500' };
    return { text: 'Strong', level: 3, color: 'bg-[#143527]' };
  }, [password]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setSuccessMsg('');

    if (!fullName || !email || !password || !confirmPassword) {
      setErrorMsg('All fields are required');
      return;
    }

    if (password !== confirmPassword) {
      setErrorMsg('Passwords do not match');
      return;
    }

    setIsLoading(true);
    try {
      const { message } = await apiFetch<{ message: string }>('/auth/register', {
        method: 'POST',
        body: JSON.stringify({ email, password, name: fullName }),
      });
      sessionStorage.setItem(PENDING_EMAIL_KEY, email.trim());
      setSuccessMsg(message);
      setTimeout(() => router.push('/verify-email'), 1500);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Registration failed or server unavailable');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="flex h-screen w-full bg-white text-[#192b21] font-sans antialiased overflow-hidden select-none">
      
      {/* ================= LEFT SECTION: REGISTRATION STATION ================= */}
      <div className="flex flex-col justify-between w-full lg:w-1/2 h-full px-6 sm:px-10 lg:px-12 xl:px-16 py-4 sm:py-5 overflow-y-auto [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
        
        {/* Top-Left: Techno-Styled Civique Logo Only */}
        <div className="flex items-center shrink-0">
          <Link href="/" className="inline-flex items-center select-none group cursor-pointer" title="Civique Platform">
            <span
              style={{
                fontFamily: 'var(--font-orbitron), sans-serif',
                letterSpacing: '0.07em',
              }}
              className="text-2xl sm:text-[1.8rem] font-black tracking-wide text-[#143527] group-hover:text-black transition-colors"
            >
              Civique
            </span>
          </Link>
        </div>

        {/* Center: Sign Up Form Box */}
        <div className="mx-auto w-full max-w-[390px] my-auto py-2">
          
          {/* Header Typography */}
          <div className="text-center space-y-1 mb-4">
            <h1 className="text-2xl sm:text-[1.7rem] font-black tracking-tight text-[#192b21]">
              Create Account
            </h1>
            <p className="text-xs text-[#667a6e] font-medium">
              Join Civique to report and verify municipal resolutions
            </p>
          </div>

          <form onSubmit={handleSubmit} className="space-y-3">
            {errorMsg && (
              <div className="flex items-center gap-2 rounded-2xl border border-rose-200 bg-rose-50 p-3 text-xs font-semibold text-rose-700 animate-in fade-in">
                <FiAlertCircle className="size-4 shrink-0 text-rose-600" />
                <span>{errorMsg}</span>
              </div>
            )}

            {successMsg && (
              <div className="flex items-center gap-2 rounded-2xl border border-[#d6e5da] bg-[#f2f7f4] p-3 text-xs font-semibold text-[#143527] animate-in fade-in">
                <FiCheck className="size-4 shrink-0 text-[#143527]" />
                <span>{successMsg}</span>
              </div>
            )}

            {/* Full Name */}
            <div className="space-y-1 text-left">
              <label htmlFor="signup-name" className="block text-xs font-bold text-[#192b21]">
                Full Name <span className="text-[#143527]">*</span>
              </label>
              <div className="flex h-10 sm:h-11 w-full items-center gap-3 rounded-full border border-[#dce2d6] bg-white px-4 shadow-2xs transition-all focus-within:border-[#143527] focus-within:ring-2 focus-within:ring-[#143527]/20">
                <FiUser className="size-4 text-[#8a9b8e] shrink-0" />
                <input
                  id="signup-name"
                  type="text"
                  required
                  placeholder="Rahul Sharma"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  className="w-full bg-transparent text-xs sm:text-sm font-medium text-[#192b21] placeholder:text-[#9ca8a0] focus:outline-none"
                />
              </div>
            </div>

            {/* Email Input */}
            <div className="space-y-1 text-left">
              <label htmlFor="signup-email" className="block text-xs font-bold text-[#192b21]">
                Email Address <span className="text-[#143527]">*</span>
              </label>
              <div className="flex h-10 sm:h-11 w-full items-center gap-3 rounded-full border border-[#dce2d6] bg-white px-4 shadow-2xs transition-all focus-within:border-[#143527] focus-within:ring-2 focus-within:ring-[#143527]/20">
                <FiMail className="size-4 text-[#8a9b8e] shrink-0" />
                <input
                  id="signup-email"
                  type="email"
                  required
                  placeholder="citizen@civique.local"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full bg-transparent text-xs sm:text-sm font-medium text-[#192b21] placeholder:text-[#9ca8a0] focus:outline-none"
                />
              </div>
            </div>

            {/* Password Input */}
            <div className="space-y-1 text-left">
              <label htmlFor="signup-password" className="block text-xs font-bold text-[#192b21]">
                Password <span className="text-[#143527]">*</span>
              </label>
              <div className="flex h-10 sm:h-11 w-full items-center gap-3 rounded-full border border-[#dce2d6] bg-white px-4 shadow-2xs transition-all focus-within:border-[#143527] focus-within:ring-2 focus-within:ring-[#143527]/20">
                <FiLock className="size-4 text-[#8a9b8e] shrink-0" />
                <input
                  id="signup-password"
                  type={showPassword ? 'text' : 'password'}
                  required
                  placeholder="Min 8 characters"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full bg-transparent text-xs sm:text-sm font-medium text-[#192b21] placeholder:text-[#9ca8a0] focus:outline-none"
                />
                <button
                  type="button"
                  aria-label="Toggle password visibility"
                  onClick={() => setShowPassword(!showPassword)}
                  className="text-[#8a9b8e] hover:text-[#192b21] transition-colors cursor-pointer"
                >
                  {showPassword ? <FiEyeOff className="size-4" /> : <FiEye className="size-4" />}
                </button>
              </div>

              {password.length > 0 && (
                <div className="flex items-center justify-between px-1 pt-0.5 text-[10px] text-[#667a6e]">
                  <span>Strength: <strong className="font-bold text-[#192b21]">{strength.text}</strong></span>
                  <div className="h-1 w-24 rounded-full bg-slate-100 overflow-hidden">
                    <div
                      className={`h-full ${strength.color} transition-all duration-300`}
                      style={{ width: `${(strength.level / 3) * 100}%` }}
                    />
                  </div>
                </div>
              )}
            </div>

            {/* Confirm Password */}
            <div className="space-y-1 text-left">
              <label htmlFor="signup-confirm" className="block text-xs font-bold text-[#192b21]">
                Confirm Password <span className="text-[#143527]">*</span>
              </label>
              <div className="flex h-10 sm:h-11 w-full items-center gap-3 rounded-full border border-[#dce2d6] bg-white px-4 shadow-2xs transition-all focus-within:border-[#143527] focus-within:ring-2 focus-within:ring-[#143527]/20">
                <FiLock className="size-4 text-[#8a9b8e] shrink-0" />
                <input
                  id="signup-confirm"
                  type="password"
                  required
                  placeholder="Re-enter password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  className="w-full bg-transparent text-xs sm:text-sm font-medium text-[#192b21] placeholder:text-[#9ca8a0] focus:outline-none"
                />
              </div>
            </div>

            {/* Primary Submit Button */}
            <button
              type="submit"
              disabled={isLoading}
              className="mt-2 flex h-10 sm:h-11 w-full items-center justify-center gap-2 rounded-full bg-[#143527] hover:bg-[#0e271c] text-white font-bold text-xs sm:text-sm tracking-wide shadow-md transition-all active:scale-[0.99] cursor-pointer disabled:opacity-50"
            >
              {isLoading ? (
                <span>Registering...</span>
              ) : (
                <>
                  <span>Create Citizen Account</span>
                  <FiArrowRight className="size-4" />
                </>
              )}
            </button>
          </form>

          {/* Bottom Sign-In Link */}
          <div className="mt-4 text-center text-xs font-medium text-[#667a6e]">
            <span>Already have an account? </span>
            <Link href="/signin" className="font-bold text-[#143527] underline underline-offset-4 hover:text-[#0b2419]">
              Sign In
            </Link>
          </div>

        </div>

        {/* Footer Note */}
        <p className="text-[11px] text-[#5b6e62] text-center lg:text-left shrink-0">
          © 2026 Civique Platform. Indore Municipal Corporation (IMC).
        </p>
      </div>

      {/* ================= RIGHT SECTION: QUOTE & ARCHITECTURAL BUILDINGS SKYLINE ================= */}
      <div className="relative hidden lg:flex flex-col justify-between w-1/2 h-full bg-white border-l border-[#eef1ea] overflow-hidden select-none shrink-0">
        
        {/* Top: Pure Inspirational Civic Quote */}
        <div className="relative z-10 px-8 xl:px-14 pt-8 xl:pt-12 max-w-xl">
          
          {/* Orange Opening Quote Icon */}
          <div className="text-[#ea580c] mb-3">
            <svg className="size-9 xl:size-10 fill-current opacity-90" viewBox="0 0 24 24">
              <path d="M14.017 21v-7.391c0-5.704 3.731-9.57 8.983-10.609l.995 2.151c-2.432.917-3.995 3.638-3.995 5.849h4v10h-9.983zm-14.017 0v-7.391c0-5.704 3.748-9.57 9-10.609l.996 2.151c-2.433.917-3.996 3.638-3.996 5.849h3.983v10h-9.983z" />
            </svg>
          </div>

          {/* Pure Civic Quote */}
          <div className="space-y-2">
            <p className="text-xl xl:text-[1.6rem] font-black text-[#192b21] leading-snug tracking-tight">
              “Every civic observation reported by a citizen brings our city one step closer to spotless streets, reliable infrastructure, and transparent public governance.”
            </p>

            {/* Closing Orange Quote Icon on Right below quote */}
            <div className="flex justify-end pt-1 text-[#ea580c]">
              <svg className="size-8 xl:size-9 fill-current opacity-85 rotate-180" viewBox="0 0 24 24">
                <path d="M14.017 21v-7.391c0-5.704 3.731-9.57 8.983-10.609l.995 2.151c-2.432.917-3.995 3.638-3.995 5.849h4v10h-9.983zm-14.017 0v-7.391c0-5.704 3.748-9.57 9-10.609l.996 2.151c-2.433.917-3.996 3.638-3.996 5.849h3.983v10h-9.983z" />
              </svg>
            </div>
          </div>

        </div>

        <div className="pointer-events-none flex min-h-0 flex-1 items-end px-8 xl:px-14 pb-6">
          <div className="mx-auto w-full max-w-[760px]"><ReportArt /></div>
        </div>

      </div>

    </div>
  );
}
