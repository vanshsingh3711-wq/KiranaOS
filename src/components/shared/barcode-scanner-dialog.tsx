"use client";

import * as React from "react";
import { Barcode, Camera, ImageUp, Keyboard, VideoOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  decodeBarcodeFromImageUrl,
  isValidBarcodeInput,
  normalizeScannedBarcode,
  startCameraBarcodeStream,
} from "@/lib/barcode-scanner";

export function BarcodeScannerDialog({
  open,
  onOpenChange,
  title = "Scan Product Barcode",
  description = "Scan using your phone/laptop camera, a USB/Bluetooth handheld scanner, or a barcode image.",
  onDetected,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title?: string;
  description?: string;
  onDetected: (barcode: string) => void;
}) {
  const [manualCode, setManualCode] = React.useState("");
  const [cameraActive, setCameraActive] = React.useState(false);
  const [cameraError, setCameraError] = React.useState<string | null>(null);
  const [decodingImage, setDecodingImage] = React.useState(false);

  const videoRef = React.useRef<HTMLVideoElement | null>(null);
  const cleanupStreamRef = React.useRef<(() => void) | null>(null);

  const stopCamera = React.useCallback(() => {
    cleanupStreamRef.current?.();
    cleanupStreamRef.current = null;
    setCameraActive(false);
  }, []);

  React.useEffect(() => {
    return () => {
      cleanupStreamRef.current?.();
      cleanupStreamRef.current = null;
    };
  }, []);

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      stopCamera();
      setManualCode("");
      setCameraError(null);
    }
    onOpenChange(nextOpen);
  };

  const handleConfirmCode = (raw: string) => {
    const clean = normalizeScannedBarcode(raw);
    if (!isValidBarcodeInput(clean)) {
      setCameraError("Barcode must be at least 3 characters.");
      return;
    }
    stopCamera();
    onOpenChange(false);
    onDetected(clean);
  };

  const handleStartCamera = async () => {
    if (cameraActive) {
      stopCamera();
      return;
    }
    setCameraError(null);
    setCameraActive(true);
    // Defer stream start until <video> renders cleanly
    requestAnimationFrame(async () => {
      if (!videoRef.current) return;
      const stopFn = await startCameraBarcodeStream({
        videoElement: videoRef.current,
        onDetected: (code) => {
          onOpenChange(false);
          onDetected(code);
        },
        onError: (msg) => {
          setCameraActive(false);
          setCameraError(msg);
        },
      });
      cleanupStreamRef.current = stopFn;
    });
  };

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setDecodingImage(true);
    setCameraError(null);
    const url = URL.createObjectURL(file);
    try {
      const code = await decodeBarcodeFromImageUrl(url);
      if (code) {
        handleConfirmCode(code);
      } else {
        setCameraError("Could not detect a readable EAN/UPC/Code128 barcode in that image.");
      }
    } finally {
      URL.revokeObjectURL(url);
      setDecodingImage(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-w-md bg-card">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-primary">
            <Barcode className="h-5 w-5 text-[#16B8A6]" />
            {title}
          </DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>

        <div className="space-y-4 text-xs">
          {/* 1. USB/Bluetooth HID Barcode Gun Input */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleConfirmCode(manualCode);
            }}
            className="space-y-1.5 rounded-md border border-border bg-[#F4F7FA] p-3"
          >
            <label className="flex items-center gap-1.5 font-semibold text-navy">
              <Keyboard className="h-3.5 w-3.5 text-[#16B8A6]" />
              Scan with Barcode Gun or Type Number
            </label>
            <div className="flex gap-2">
              <Input
                value={manualCode}
                onChange={(e) => setManualCode(e.target.value)}
                placeholder="Point scanner gun here or type number..."
                autoFocus
                className="h-9 bg-white font-mono text-xs"
              />
              <Button
                type="submit"
                size="sm"
                className="h-9 bg-[#172B4D] text-white hover:bg-[#10203b]"
              >
                Find Item
              </Button>
            </div>
          </form>

          {/* 2. Live Camera Scanner */}
          <div className="space-y-2 rounded-md border border-border p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-navy">Use Phone or Laptop Camera</span>
              <Button
                type="button"
                size="sm"
                onClick={() => void handleStartCamera()}
                className={
                  cameraActive
                    ? "bg-destructive text-white hover:bg-destructive/90"
                    : "bg-[#16B8A6] text-white hover:bg-[#13a090]"
                }
              >
                {cameraActive ? (
                  <>
                    <VideoOff className="mr-1.5 h-3.5 w-3.5" />
                    Stop Camera
                  </>
                ) : (
                  <>
                    <Camera className="mr-1.5 h-3.5 w-3.5" />
                    Start Camera
                  </>
                )}
              </Button>
            </div>

            {cameraActive ? (
              <div className="relative overflow-hidden rounded-md border border-[#16B8A6] bg-black">
                <video
                  ref={videoRef}
                  muted
                  playsInline
                  className="h-48 w-full object-cover"
                />
                <div className="pointer-events-none absolute inset-x-8 top-1/2 h-0.5 -translate-y-1/2 bg-[#16B8A6]/80 shadow-[0_0_8px_#16B8A6]" />
              </div>
            ) : null}

            {/* 3. Barcode Photo Upload Fallback */}
            <label className="flex cursor-pointer items-center justify-center gap-1.5 rounded border border-dashed border-border bg-[#F4F7FA]/70 px-3 py-2 text-[11px] font-medium text-navy hover:border-[#16B8A6]">
              <ImageUp className="h-3.5 w-3.5 text-[#16B8A6]" />
              <span>{decodingImage ? "Reading photo..." : "Or pick barcode photo"}</span>
              <input
                type="file"
                accept="image/*"
                capture="environment"
                onChange={(e) => void handleImageUpload(e)}
                className="hidden"
              />
            </label>

            {cameraError ? (
              <div className="rounded bg-destructive/10 px-2.5 py-2 text-[11px] text-destructive">
                {cameraError}
              </div>
            ) : null}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
