"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  CheckCircle2,
  Edit3,
  KeyRound,
  LogOut,
  MapPin,
  Phone,
  Plus,
  ShieldCheck,
  ShoppingBag,
  Trash2,
  User,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useToast } from "@/hooks/use-toast";
import type { CustomerAddressDto } from "@/modules/online-store/customer-auth.service";
import type { PublicStoreDto } from "@/modules/online-store/storefront.queries";

interface CustomerProfileView {
  id: string;
  phone: string;
  fullName: string | null;
  email: string | null;
  hasPassword?: boolean;
}

const EMPTY_ADDRESS_FORM = {
  label: "Home",
  recipientName: "",
  phone: "",
  line1: "",
  line2: "",
  landmark: "",
  city: "",
  pincode: "",
  isDefault: true,
};

export function StorefrontAccountClient({
  store,
  initialAccount,
  initialAddresses,
  nextPath,
  otpEnabled = true,
}: {
  store: PublicStoreDto;
  initialAccount: CustomerProfileView | null;
  initialAddresses: CustomerAddressDto[];
  nextPath?: string | null;
  otpEnabled?: boolean;
}) {
  const router = useRouter();
  const { toast } = useToast();

  const [account, setAccount] = React.useState<CustomerProfileView | null>(initialAccount);
  const [addresses, setAddresses] = React.useState<CustomerAddressDto[]>(initialAddresses);

  // Auth mode: default to ₹0 Phone + PIN/Password (works on Vercel without SMS)
  const [authMode, setAuthMode] = React.useState<"login" | "register" | "otp">("login");
  const [passwordInput, setPasswordInput] = React.useState("");
  const [pwBusy, setPwBusy] = React.useState(false);

  // Logged-in Set/Change PIN or Password state
  const [currentPin, setCurrentPin] = React.useState("");
  const [newPin, setNewPin] = React.useState("");
  const [pinUpdateBusy, setPinUpdateBusy] = React.useState(false);

  // OTP Login State
  const [phoneInput, setPhoneInput] = React.useState("");
  const [challengeId, setChallengeId] = React.useState<string | null>(null);
  const [phoneMasked, setPhoneMasked] = React.useState<string | null>(null);
  const [devOtpPreview, setDevOtpPreview] = React.useState<string | null>(null);
  const [otpCode, setOtpCode] = React.useState("");
  const [signupName, setSignupName] = React.useState("");
  const [otpBusy, setOtpBusy] = React.useState(false);

  // Profile Form State
  const [fullName, setFullName] = React.useState(initialAccount?.fullName ?? "");
  const [email, setEmail] = React.useState(initialAccount?.email ?? "");
  const [profileBusy, setProfileBusy] = React.useState(false);

  // Address Form State
  const [showAddressForm, setShowAddressForm] = React.useState(initialAddresses.length === 0);
  const [editingAddressId, setEditingAddressId] = React.useState<string | null>(null);
  const [addrForm, setAddrForm] = React.useState(() => ({
    ...EMPTY_ADDRESS_FORM,
    recipientName: initialAccount?.fullName ?? "",
    phone: initialAccount?.phone ? initialAccount.phone.slice(-10) : "",
    city: "",
    pincode: store.serviceablePincodes[0] ?? "",
    isDefault: initialAddresses.length === 0,
  }));
  const [addrBusy, setAddrBusy] = React.useState(false);

  async function refreshAddresses() {
    const res = await fetch(`/api/public/store/${store.slug}/addresses`);
    if (res.ok) {
      const json = await res.json();
      setAddresses(json.data.items ?? []);
    }
  }

  async function handlePasswordAuth(e: React.FormEvent, mode: "login" | "register") {
    e.preventDefault();
    setPwBusy(true);
    try {
      const endpoint =
        mode === "register"
          ? `/api/public/store/${store.slug}/auth/password/register`
          : `/api/public/store/${store.slug}/auth/password/login`;
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          phone: phoneInput,
          password: passwordInput,
          ...(mode === "register" && signupName.trim() ? { fullName: signupName.trim() } : {}),
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        toast({
          title: mode === "register" ? "Could not create account" : "Sign-in failed",
          description: json?.error?.message ?? "Please check your mobile number and PIN/password.",
          variant: "destructive",
        });
        return;
      }

      const signedIn: CustomerProfileView = json.data.customerAccount;
      setAccount(signedIn);
      setFullName(signedIn.fullName ?? "");
      setEmail(signedIn.email ?? "");
      setPasswordInput("");
      setAddrForm((prev) => ({
        ...prev,
        recipientName: prev.recipientName || signedIn.fullName || "",
        phone: prev.phone || signedIn.phone.slice(-10),
      }));

      await refreshAddresses();
      toast({
        title: mode === "register" ? "Account created" : "Signed in",
        description: "Your shopping profile is ready.",
      });

      if (nextPath && nextPath.startsWith(`/store/${store.slug}`)) {
        router.push(nextPath);
      }
      router.refresh();
    } catch {
      toast({
        title: "Network error",
        description: "Unable to sign in right now.",
        variant: "destructive",
      });
    } finally {
      setPwBusy(false);
    }
  }

  async function handleUpdatePin(e: React.FormEvent) {
    e.preventDefault();
    setPinUpdateBusy(true);
    try {
      const res = await fetch(`/api/public/store/${store.slug}/auth/password`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          currentPassword: currentPin || undefined,
          newPassword: newPin,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        toast({
          title: "Could not update PIN / password",
          description: json?.error?.message ?? "Please check your inputs.",
          variant: "destructive",
        });
        return;
      }
      setAccount((prev) => (prev ? { ...prev, hasPassword: true } : prev));
      setCurrentPin("");
      setNewPin("");
      toast({ title: "PIN / password saved" });
    } finally {
      setPinUpdateBusy(false);
    }
  }

  async function handleRequestOtp(e: React.FormEvent) {
    e.preventDefault();
    setOtpBusy(true);
    try {
      const res = await fetch(`/api/public/store/${store.slug}/auth/otp/request`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone: phoneInput }),
      });
      const json = await res.json();
      if (!res.ok) {
        toast({
          title: "Could not send OTP",
          description: json?.error?.message ?? "Please enter a valid 10-digit Indian mobile number.",
          variant: "destructive",
        });
        return;
      }
      setChallengeId(json.data.challengeId);
      setPhoneMasked(json.data.phoneMasked);
      setDevOtpPreview(json.data.devOtpPreview ?? null);
      toast({
        title: "OTP sent",
        description: `Enter the 6-digit OTP sent to ${json.data.phoneMasked}.`,
      });
    } catch {
      toast({
        title: "Network error",
        description: "Unable to request OTP right now.",
        variant: "destructive",
      });
    } finally {
      setOtpBusy(false);
    }
  }

  async function handleVerifyOtp(e: React.FormEvent) {
    e.preventDefault();
    if (!challengeId) return;
    setOtpBusy(true);
    try {
      const res = await fetch(`/api/public/store/${store.slug}/auth/otp/verify`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          challengeId,
          phone: phoneInput,
          otp: otpCode,
          fullName: signupName.trim() || undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        toast({
          title: "OTP verification failed",
          description: json?.error?.message ?? "Invalid OTP code.",
          variant: "destructive",
        });
        return;
      }

      const signedIn: CustomerProfileView = json.data.customerAccount;
      setAccount(signedIn);
      setFullName(signedIn.fullName ?? "");
      setEmail(signedIn.email ?? "");
      setChallengeId(null);
      setOtpCode("");
      setDevOtpPreview(null);
      setAddrForm((prev) => ({
        ...prev,
        recipientName: prev.recipientName || signedIn.fullName || "",
        phone: prev.phone || signedIn.phone.slice(-10),
      }));

      await refreshAddresses();
      toast({ title: "Signed in", description: "Your shopping profile is ready." });

      if (nextPath && nextPath.startsWith(`/store/${store.slug}`)) {
        router.push(nextPath);
      }
      router.refresh();
    } catch {
      toast({
        title: "Network error",
        description: "Unable to verify OTP right now.",
        variant: "destructive",
      });
    } finally {
      setOtpBusy(false);
    }
  }

  async function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    setProfileBusy(true);
    try {
      const res = await fetch(`/api/public/store/${store.slug}/auth/me`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fullName: fullName.trim() || undefined,
          email: email.trim() || null,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        toast({
          title: "Could not save profile",
          description: json?.error?.message ?? "Please check the fields.",
          variant: "destructive",
        });
        return;
      }
      setAccount(json.data.customerAccount);
      toast({ title: "Profile updated" });
      router.refresh();
    } catch {
      toast({ title: "Network error", variant: "destructive" });
    } finally {
      setProfileBusy(false);
    }
  }

  async function handleSignOut() {
    setProfileBusy(true);
    try {
      await fetch(`/api/public/store/${store.slug}/auth/logout`, { method: "POST" });
      setAccount(null);
      setAddresses([]);
      toast({ title: "Signed out" });
      router.refresh();
    } finally {
      setProfileBusy(false);
    }
  }

  function startNewAddress() {
    setEditingAddressId(null);
    setAddrForm({
      ...EMPTY_ADDRESS_FORM,
      recipientName: account?.fullName ?? "",
      phone: account?.phone ? account.phone.slice(-10) : "",
      city: "",
      pincode: store.serviceablePincodes[0] ?? "",
      isDefault: addresses.length === 0,
    });
    setShowAddressForm(true);
  }

  function startEditAddress(addr: CustomerAddressDto) {
    setEditingAddressId(addr.id);
    setAddrForm({
      label: addr.label,
      recipientName: addr.recipientName,
      phone: addr.phone.slice(-10),
      line1: addr.line1,
      line2: addr.line2 ?? "",
      landmark: addr.landmark ?? "",
      city: addr.city,
      pincode: addr.pincode,
      isDefault: addr.isDefault,
    });
    setShowAddressForm(true);
  }

  async function handleSaveAddress(e: React.FormEvent) {
    e.preventDefault();
    setAddrBusy(true);
    try {
      const payload = {
        label: addrForm.label.trim() || "Home",
        recipientName: addrForm.recipientName.trim(),
        phone: addrForm.phone.trim(),
        line1: addrForm.line1.trim(),
        line2: addrForm.line2.trim() || undefined,
        landmark: addrForm.landmark.trim() || undefined,
        city: addrForm.city.trim(),
        pincode: addrForm.pincode.trim(),
        isDefault: addrForm.isDefault,
      };
      const url = editingAddressId
        ? `/api/public/store/${store.slug}/addresses/${editingAddressId}`
        : `/api/public/store/${store.slug}/addresses`;
      const method = editingAddressId ? "PATCH" : "POST";

      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) {
        toast({
          title: "Could not save address",
          description: json?.error?.message ?? "Please verify pincode and required fields.",
          variant: "destructive",
        });
        return;
      }

      await refreshAddresses();
      setShowAddressForm(false);
      setEditingAddressId(null);
      toast({ title: editingAddressId ? "Address updated" : "Address saved" });
    } catch {
      toast({ title: "Network error", variant: "destructive" });
    } finally {
      setAddrBusy(false);
    }
  }

  async function handleSetDefault(addr: CustomerAddressDto) {
    setAddrBusy(true);
    try {
      const res = await fetch(`/api/public/store/${store.slug}/addresses/${addr.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          label: addr.label,
          recipientName: addr.recipientName,
          phone: addr.phone,
          line1: addr.line1,
          line2: addr.line2 ?? undefined,
          landmark: addr.landmark ?? undefined,
          city: addr.city,
          pincode: addr.pincode,
          isDefault: true,
        }),
      });
      if (res.ok) {
        await refreshAddresses();
        toast({ title: "Default delivery address updated" });
      }
    } finally {
      setAddrBusy(false);
    }
  }

  async function handleDeleteAddress(addressId: string) {
    setAddrBusy(true);
    try {
      const res = await fetch(`/api/public/store/${store.slug}/addresses/${addressId}`, {
        method: "DELETE",
      });
      if (res.ok) {
        await refreshAddresses();
        toast({ title: "Address removed" });
      }
    } finally {
      setAddrBusy(false);
    }
  }

  return (
    <main className="mx-auto max-w-4xl px-3 py-5 pb-20 sm:px-6">
      {!account ? (
        <div className="mx-auto max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-xs sm:p-6">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#16B8A6]/15 text-[#16B8A6]">
              <KeyRound className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h1 className="text-lg font-bold text-[#172B4D]">
                {authMode === "register"
                  ? "Create Customer Account"
                  : authMode === "otp"
                    ? "Sign in with Mobile OTP"
                    : "Sign in to Your Account"}
              </h1>
              <p className="text-xs text-slate-600">
                Quick shopping access for {store.name}
              </p>
            </div>
          </div>

          <div
            className={`mt-4 grid ${otpEnabled ? "grid-cols-3" : "grid-cols-2"} gap-1 rounded-xl bg-[#F4F7FA] p-1 text-xs font-semibold`}
          >
            <button
              type="button"
              onClick={() => setAuthMode("login")}
              className={`min-h-[36px] rounded-lg transition-colors ${
                authMode === "login"
                  ? "bg-white text-[#172B4D] shadow-2xs"
                  : "text-slate-600 hover:text-[#172B4D]"
              }`}
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => setAuthMode("register")}
              className={`min-h-[36px] rounded-lg transition-colors ${
                authMode === "register"
                  ? "bg-white text-[#172B4D] shadow-2xs"
                  : "text-slate-600 hover:text-[#172B4D]"
              }`}
            >
              New User
            </button>
            {otpEnabled ? (
              <button
                type="button"
                onClick={() => setAuthMode("otp")}
                className={`min-h-[36px] rounded-lg transition-colors ${
                  authMode === "otp"
                    ? "bg-white text-[#172B4D] shadow-2xs"
                    : "text-slate-600 hover:text-[#172B4D]"
                }`}
              >
                OTP
              </button>
            ) : null}
          </div>

          {!otpEnabled || authMode !== "otp" ? (
            <form
              onSubmit={(e) => void handlePasswordAuth(e, authMode === "register" ? "register" : "login")}
              className="mt-5 space-y-4"
            >
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-[#172B4D]">
                  10-Digit Mobile Number
                </label>
                <div className="flex items-center rounded-lg border border-slate-200 bg-white px-3 focus-within:border-[#16B8A6]">
                  <span className="mr-2 text-sm font-semibold text-slate-500">+91</span>
                  <Input
                    type="tel"
                    inputMode="numeric"
                    required
                    value={phoneInput}
                    onChange={(e) => setPhoneInput(e.target.value)}
                    placeholder="9876543210"
                    className="h-11 border-0 px-0 shadow-none focus-visible:ring-0"
                  />
                </div>
              </div>

              {authMode === "register" ? (
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-[#172B4D]">
                    Your Name
                  </label>
                  <Input
                    type="text"
                    value={signupName}
                    onChange={(e) => setSignupName(e.target.value)}
                    placeholder="e.g., Priya Sharma"
                    className="h-11"
                  />
                </div>
              ) : null}

              <div>
                <label className="mb-1.5 block text-xs font-semibold text-[#172B4D]">
                  {authMode === "register" ? "Create 4-Digit PIN or Password" : "4-Digit PIN or Password"}
                </label>
                <Input
                  type="password"
                  required
                  minLength={authMode === "register" ? 4 : 1}
                  maxLength={72}
                  autoComplete={authMode === "register" ? "new-password" : "current-password"}
                  value={passwordInput}
                  onChange={(e) => setPasswordInput(e.target.value)}
                  placeholder={authMode === "register" ? "At least 4 digits / characters" : "Enter your PIN or password"}
                  className="h-11"
                />
              </div>

              <Button
                type="submit"
                disabled={pwBusy}
                className="min-h-[44px] w-full bg-[#16B8A6] font-semibold text-white hover:bg-[#139c8d]"
              >
                {pwBusy
                  ? "Please wait..."
                  : authMode === "register"
                    ? "Create Account & Continue"
                    : "Sign In & Continue"}
              </Button>
            </form>
          ) : !challengeId ? (
            <form onSubmit={handleRequestOtp} className="mt-5 space-y-4">
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-[#172B4D]">
                  10-Digit Mobile Number
                </label>
                <div className="flex items-center rounded-lg border border-slate-200 bg-white px-3 focus-within:border-[#16B8A6]">
                  <span className="mr-2 text-sm font-semibold text-slate-500">+91</span>
                  <Input
                    type="tel"
                    inputMode="numeric"
                    required
                    value={phoneInput}
                    onChange={(e) => setPhoneInput(e.target.value)}
                    placeholder="9876543210"
                    className="h-11 border-0 px-0 shadow-none focus-visible:ring-0"
                  />
                </div>
              </div>

              <Button
                type="submit"
                disabled={otpBusy}
                className="min-h-[44px] w-full bg-[#16B8A6] font-semibold text-white hover:bg-[#139c8d]"
              >
                {otpBusy ? "Sending OTP..." : "Send OTP"}
              </Button>
            </form>
          ) : (
            <form onSubmit={handleVerifyOtp} className="mt-5 space-y-4">
              <div className="rounded-lg border border-slate-200 bg-[#F4F7FA] px-3 py-2.5 text-xs text-[#172B4D]">
                OTP sent to <span className="font-bold">{phoneMasked}</span>.
                {devOtpPreview ? (
                  <div className="mt-1 font-mono text-[12px] font-bold text-[#0e7c70]">
                    Dev Preview OTP: {devOtpPreview}
                  </div>
                ) : null}
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-[#172B4D]">
                  6-Digit OTP Code
                </label>
                <Input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  required
                  value={otpCode}
                  onChange={(e) => setOtpCode(e.target.value)}
                  placeholder="Enter 6-digit OTP"
                  className="h-11 tracking-widest"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-[#172B4D]">
                  Your Name (optional for first visit)
                </label>
                <Input
                  type="text"
                  value={signupName}
                  onChange={(e) => setSignupName(e.target.value)}
                  placeholder="e.g., Priya Sharma"
                  className="h-11"
                />
              </div>

              <Button
                type="submit"
                disabled={otpBusy}
                className="min-h-[44px] w-full bg-[#16B8A6] font-semibold text-white hover:bg-[#139c8d]"
              >
                {otpBusy ? "Verifying..." : "Verify & Continue"}
              </Button>

              <div className="flex items-center justify-between text-xs">
                <button
                  type="button"
                  onClick={() => {
                    setChallengeId(null);
                    setOtpCode("");
                    setDevOtpPreview(null);
                  }}
                  className="font-medium text-slate-600 hover:underline"
                >
                  Change mobile number
                </button>
                <button
                  type="button"
                  disabled={otpBusy}
                  onClick={handleRequestOtp}
                  className="font-semibold text-[#16B8A6] hover:underline"
                >
                  Resend OTP
                </button>
              </div>
            </form>
          )}

          <div className="mt-5 flex items-start gap-2 rounded-lg border border-slate-200 bg-[#F4F7FA] p-3 text-xs text-slate-600">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#16B8A6]" aria-hidden="true" />
            <span>
              Your online shopping account is private to your mobile number and does not
              automatically link or modify the store&apos;s in-shop Udhaar khata.
            </span>
          </div>
        </div>
      ) : (
        <div className="space-y-5">
          {/* Profile Card */}
          <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#172B4D] text-white">
                  <User className="h-5 w-5" aria-hidden="true" />
                </div>
                <div>
                  <h1 className="text-lg font-bold text-[#172B4D]">
                    {account.fullName || "My Customer Account"}
                  </h1>
                  <div className="flex items-center gap-1.5 text-xs text-slate-600">
                    <Phone className="h-3.5 w-3.5 text-[#16B8A6]" aria-hidden="true" />
                    <span>+{account.phone}</span>
                    <Badge
                      variant="secondary"
                      className="ml-1 bg-emerald-50 text-[11px] font-semibold text-emerald-700"
                    >
                      Verified Mobile
                    </Badge>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Button asChild variant="outline" size="sm" className="min-h-[38px]">
                  <Link href={`/store/${store.slug}/orders`}>My Orders</Link>
                </Button>
                <Button asChild variant="outline" size="sm" className="min-h-[38px]">
                  <Link href={`/store/${store.slug}/cart`}>
                    <ShoppingBag className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                    View Cart
                  </Link>
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={profileBusy}
                  onClick={handleSignOut}
                  className="min-h-[38px] text-slate-700"
                >
                  <LogOut className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                  Sign Out
                </Button>
              </div>
            </div>

            <form
              onSubmit={handleSaveProfile}
              className="mt-5 grid gap-3 border-t border-slate-100 pt-4 sm:grid-cols-3"
            >
              <div>
                <label className="mb-1 block text-xs font-semibold text-[#172B4D]">Full Name</label>
                <Input
                  type="text"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Your name"
                  className="h-10"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-[#172B4D]">
                  Email (optional)
                </label>
                <Input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@example.com"
                  className="h-10"
                />
              </div>
              <div className="flex items-end">
                <Button
                  type="submit"
                  disabled={profileBusy}
                  className="min-h-[40px] w-full bg-[#172B4D] text-white hover:bg-[#10203b]"
                >
                  {profileBusy ? "Saving..." : "Save Profile"}
                </Button>
              </div>
            </form>

            <form
              onSubmit={(e) => void handleUpdatePin(e)}
              className="mt-4 grid gap-3 border-t border-slate-100 pt-4 sm:grid-cols-3"
            >
              {account.hasPassword ? (
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#172B4D]">
                    Current PIN / Password
                  </label>
                  <Input
                    type="password"
                    required
                    value={currentPin}
                    onChange={(e) => setCurrentPin(e.target.value)}
                    placeholder="Current PIN"
                    className="h-10"
                  />
                </div>
              ) : null}
              <div>
                <label className="mb-1 block text-xs font-semibold text-[#172B4D]">
                  {account.hasPassword ? "New PIN / Password" : "Set 4-Digit PIN / Password"}
                </label>
                <Input
                  type="password"
                  required
                  minLength={4}
                  maxLength={72}
                  value={newPin}
                  onChange={(e) => setNewPin(e.target.value)}
                  placeholder="Min 4 digits / chars"
                  className="h-10"
                />
              </div>
              <div className="flex items-end">
                <Button
                  type="submit"
                  variant="outline"
                  disabled={pinUpdateBusy}
                  className="min-h-[40px] w-full border-[#16B8A6] text-[#0e7c70] hover:bg-[#16B8A6]/10"
                >
                  {pinUpdateBusy
                    ? "Saving..."
                    : account.hasPassword
                      ? "Update PIN / Password"
                      : "Save PIN / Password"}
                </Button>
              </div>
            </form>

            <div className="mt-4 flex items-start gap-2 rounded-lg bg-[#F4F7FA] px-3 py-2 text-xs text-slate-600">
              <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#16B8A6]" aria-hidden="true" />
              <span>
                Online customer profiles remain strictly separate from store Udhaar khata records.
              </span>
            </div>
          </section>

          {/* Saved Delivery Addresses */}
          <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-bold text-[#172B4D]">Saved Delivery Addresses</h2>
                <p className="text-xs text-slate-500">
                  {store.serviceablePincodes.length > 0
                    ? `${store.name} delivers to pincodes: ${store.serviceablePincodes.join(", ")}`
                    : `Delivery availability is checked against ${store.name}'s configured area`}
                </p>
              </div>
              <Button
                type="button"
                size="sm"
                onClick={startNewAddress}
                className="min-h-[38px] bg-[#16B8A6] text-white hover:bg-[#139c8d]"
              >
                <Plus className="mr-1 h-4 w-4" aria-hidden="true" />
                Add Address
              </Button>
            </div>

            {showAddressForm ? (
              <form
                onSubmit={handleSaveAddress}
                className="mt-4 space-y-3 rounded-xl border border-slate-200 bg-[#F4F7FA] p-4"
              >
                <div className="text-sm font-bold text-[#172B4D]">
                  {editingAddressId ? "Edit Address" : "New Delivery Address"}
                </div>

                <div className="grid gap-3 sm:grid-cols-3">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[#172B4D]">
                      Label
                    </label>
                    <Input
                      required
                      value={addrForm.label}
                      onChange={(e) => setAddrForm((p) => ({ ...p, label: e.target.value }))}
                      placeholder="Home / Work"
                      className="h-10 bg-white"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[#172B4D]">
                      Recipient Name
                    </label>
                    <Input
                      required
                      value={addrForm.recipientName}
                      onChange={(e) =>
                        setAddrForm((p) => ({ ...p, recipientName: e.target.value }))
                      }
                      placeholder="Full name"
                      className="h-10 bg-white"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[#172B4D]">
                      Contact Mobile
                    </label>
                    <Input
                      required
                      inputMode="numeric"
                      value={addrForm.phone}
                      onChange={(e) => setAddrForm((p) => ({ ...p, phone: e.target.value }))}
                      placeholder="10-digit mobile"
                      className="h-10 bg-white"
                    />
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#172B4D]">
                    House / Flat / Building / Street
                  </label>
                  <Input
                    required
                    value={addrForm.line1}
                    onChange={(e) => setAddrForm((p) => ({ ...p, line1: e.target.value }))}
                    placeholder="e.g., Flat 302, Sai Residency, MG Road"
                    className="h-10 bg-white"
                  />
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[#172B4D]">
                      Area / Colony (optional)
                    </label>
                    <Input
                      value={addrForm.line2}
                      onChange={(e) => setAddrForm((p) => ({ ...p, line2: e.target.value }))}
                      placeholder="e.g., Kothrud"
                      className="h-10 bg-white"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[#172B4D]">
                      Landmark (optional)
                    </label>
                    <Input
                      value={addrForm.landmark}
                      onChange={(e) => setAddrForm((p) => ({ ...p, landmark: e.target.value }))}
                      placeholder="Near Ganesh Mandir"
                      className="h-10 bg-white"
                    />
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[#172B4D]">City</label>
                    <Input
                      required
                      value={addrForm.city}
                      onChange={(e) => setAddrForm((p) => ({ ...p, city: e.target.value }))}
                      placeholder="City"
                      className="h-10 bg-white"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[#172B4D]">
                      6-Digit Pincode
                    </label>
                    <Input
                      required
                      inputMode="numeric"
                      maxLength={6}
                      value={addrForm.pincode}
                      onChange={(e) => setAddrForm((p) => ({ ...p, pincode: e.target.value }))}
                      placeholder="411038"
                      className="h-10 bg-white"
                    />
                  </div>
                </div>

                <label className="flex items-center gap-2 text-xs font-medium text-[#172B4D]">
                  <input
                    type="checkbox"
                    checked={addrForm.isDefault}
                    onChange={(e) => setAddrForm((p) => ({ ...p, isDefault: e.target.checked }))}
                    className="h-4 w-4 accent-[#16B8A6]"
                  />
                  Set as default delivery address
                </label>

                <div className="flex flex-wrap gap-2 pt-1">
                  <Button
                    type="submit"
                    disabled={addrBusy}
                    className="min-h-[40px] bg-[#16B8A6] text-white hover:bg-[#139c8d]"
                  >
                    {addrBusy ? "Saving..." : editingAddressId ? "Update Address" : "Save Address"}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      setShowAddressForm(false);
                      setEditingAddressId(null);
                    }}
                    className="min-h-[40px] bg-white"
                  >
                    Cancel
                  </Button>
                </div>
              </form>
            ) : null}

            {addresses.length === 0 ? (
              <div className="mt-4 rounded-xl border border-dashed border-slate-200 p-6 text-center text-sm text-slate-500">
                No saved addresses yet. Add your delivery address above.
              </div>
            ) : (
              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                {addresses.map((addr) => (
                  <div
                    key={addr.id}
                    className={`rounded-xl border p-3.5 ${
                      addr.isDefault
                        ? "border-[#16B8A6] bg-[#16B8A6]/5"
                        : "border-slate-200 bg-white"
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <MapPin className="h-3.5 w-3.5 text-[#16B8A6]" aria-hidden="true" />
                        <span className="text-xs font-bold uppercase tracking-wide text-[#172B4D]">
                          {addr.label}
                        </span>
                        {addr.isDefault ? (
                          <Badge className="bg-[#16B8A6] text-[10px] text-white hover:bg-[#16B8A6]">
                            Default
                          </Badge>
                        ) : null}
                      </div>
                      {addr.isServiceable ? (
                        <Badge
                          variant="secondary"
                          className="bg-emerald-50 text-[10px] font-semibold text-emerald-700"
                        >
                          <CheckCircle2 className="mr-1 h-3 w-3" aria-hidden="true" />
                          Serviceable
                        </Badge>
                      ) : (
                        <Badge
                          variant="secondary"
                          className="bg-amber-50 text-[10px] font-semibold text-amber-800"
                        >
                          Pickup Only / Out of Area
                        </Badge>
                      )}
                    </div>

                    <div className="mt-2 text-sm font-semibold text-[#172B4D]">
                      {addr.recipientName} · +{addr.phone}
                    </div>
                    <div className="mt-0.5 text-xs text-slate-600">
                      {addr.line1}
                      {addr.line2 ? `, ${addr.line2}` : ""}
                      {addr.landmark ? ` (${addr.landmark})` : ""}
                      <br />
                      {addr.city} — {addr.pincode}
                    </div>

                    <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-2.5">
                      <button
                        type="button"
                        onClick={() => startEditAddress(addr)}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-[#172B4D] hover:underline"
                      >
                        <Edit3 className="h-3 w-3" aria-hidden="true" />
                        Edit
                      </button>
                      {!addr.isDefault ? (
                        <button
                          type="button"
                          disabled={addrBusy}
                          onClick={() => void handleSetDefault(addr)}
                          className="text-xs font-semibold text-[#16B8A6] hover:underline"
                        >
                          Set Default
                        </button>
                      ) : null}
                      <button
                        type="button"
                        disabled={addrBusy}
                        onClick={() => void handleDeleteAddress(addr.id)}
                        className="ml-auto inline-flex items-center gap-1 text-xs font-medium text-red-600 hover:underline"
                      >
                        <Trash2 className="h-3 w-3" aria-hidden="true" />
                        Delete
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}
    </main>
  );
}
