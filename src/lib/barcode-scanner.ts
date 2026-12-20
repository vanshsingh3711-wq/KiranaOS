import { BrowserMultiFormatReader } from "@zxing/browser";
import { BarcodeFormat, DecodeHintType } from "@zxing/library";

export function normalizeScannedBarcode(raw: string): string {
  return raw.replace(/[\r\n\t]+/g, "").trim();
}

export function isValidBarcodeInput(code: string): boolean {
  const clean = normalizeScannedBarcode(code);
  return clean.length >= 3 && clean.length <= 64 && !/\s{2,}/.test(clean);
}

const SUPPORTED_FORMATS = [
  BarcodeFormat.EAN_13,
  BarcodeFormat.EAN_8,
  BarcodeFormat.UPC_A,
  BarcodeFormat.UPC_E,
  BarcodeFormat.CODE_128,
  BarcodeFormat.CODE_39,
  BarcodeFormat.ITF,
  BarcodeFormat.QR_CODE,
];

function createZxingReader(): BrowserMultiFormatReader {
  const hints = new Map<DecodeHintType, unknown>();
  hints.set(DecodeHintType.POSSIBLE_FORMATS, SUPPORTED_FORMATS);
  hints.set(DecodeHintType.TRY_HARDER, true);
  return new BrowserMultiFormatReader(hints);
}

export async function decodeBarcodeFromImageUrl(imageUrl: string): Promise<string | null> {
  try {
    const reader = createZxingReader();
    const res = await reader.decodeFromImageUrl(imageUrl);
    const text = normalizeScannedBarcode(res.getText());
    return text || null;
  } catch {
    return null;
  }
}

interface NativeBarcodeDetector {
  detect: (source: HTMLVideoElement) => Promise<Array<{ rawValue?: string }>>;
}

function getNativeBarcodeDetector(): NativeBarcodeDetector | null {
  if (typeof window === "undefined") return null;
  const Detector = (
    window as unknown as {
      BarcodeDetector?: new (opts: { formats: string[] }) => NativeBarcodeDetector;
    }
  ).BarcodeDetector;
  if (!Detector) return null;
  try {
    return new Detector({
      formats: ["ean_13", "ean_8", "upc_a", "upc_e", "code_128", "code_39", "itf", "qr_code"],
    });
  } catch {
    return null;
  }
}

/**
 * Starts rear-camera video decoding using native Chrome BarcodeDetector when available,
 * falling back to @zxing/browser for Firefox / Safari / desktop browsers.
 * Returns a cleanup function that immediately stops camera tracks.
 */
export async function startCameraBarcodeStream(params: {
  videoElement: HTMLVideoElement;
  onDetected: (barcode: string) => void;
  onError: (message: string) => void;
}): Promise<() => void> {
  if (
    typeof navigator === "undefined" ||
    !navigator.mediaDevices ||
    typeof navigator.mediaDevices.getUserMedia !== "function"
  ) {
    params.onError(
      "Camera API requires HTTPS or localhost in a modern browser. Use USB scanner or upload a barcode image.",
    );
    return () => {};
  }

  let stopped = false;
  let stream: MediaStream | null = null;
  let timerId: number | null = null;
  let zxingControls: { stop: () => void } | null = null;

  const stopAll = () => {
    stopped = true;
    if (timerId !== null) {
      window.clearInterval(timerId);
      timerId = null;
    }
    if (zxingControls) {
      try {
        zxingControls.stop();
      } catch {
        // ignore stop error
      }
      zxingControls = null;
    }
    if (stream) {
      stream.getTracks().forEach((t) => t.stop());
      stream = null;
    }
    params.videoElement.srcObject = null;
  };

  try {
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" } },
        audio: false,
      });
    } catch {
      stream = await navigator.mediaDevices.getUserMedia({
        video: true,
        audio: false,
      });
    }
    if (stopped) {
      stopAll();
      return stopAll;
    }

    params.videoElement.srcObject = stream;
    await params.videoElement.play();

    const nativeDetector = getNativeBarcodeDetector();
    if (nativeDetector) {
      timerId = window.setInterval(async () => {
        if (stopped || params.videoElement.readyState < 2) return;
        try {
          const hits = await nativeDetector.detect(params.videoElement);
          const raw = hits.find((h) => h.rawValue && h.rawValue.trim())?.rawValue;
          if (raw && !stopped) {
            const clean = normalizeScannedBarcode(raw);
            if (clean) {
              stopAll();
              params.onDetected(clean);
            }
          }
        } catch {
          // ignore transient frame read error
        }
      }, 180);
    } else {
      const reader = createZxingReader();
      zxingControls = await reader.decodeFromStream(
        stream,
        params.videoElement,
        (result) => {
          if (result && !stopped) {
            const clean = normalizeScannedBarcode(result.getText());
            if (clean) {
              stopAll();
              params.onDetected(clean);
            }
          }
        },
      );
    }
  } catch (err) {
    stopAll();
    params.onError(
      err instanceof Error
        ? `Camera unavailable (${err.message}). Scan with USB handheld or upload photo.`
        : "Could not access camera. Use USB scanner or upload barcode photo.",
    );
  }

  return stopAll;
}
