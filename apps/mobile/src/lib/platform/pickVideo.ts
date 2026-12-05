// NATIVE: record a video with the camera or pick one from the library (videos only, at most 60 s).
import * as ImagePicker from 'expo-image-picker';
import { VIDEO_MAX_MS } from '@/lib/video/policy';

export interface PickedVideo {
  /** file:// / content:// (native) or blob: (web) */
  uri: string;
  mime: string | null;
  sizeBytes: number | null;
  durationMs: number | null;
  width: number | null;
  height: number | null;
  name: string;
  /** what the picker says it is ('video', 'image', ...) */
  type: string | null;
}

export type PickResult = { kind: 'picked'; video: PickedVideo } | { kind: 'canceled' } | { kind: 'denied' };

export async function pickVideo(from: 'camera' | 'library'): Promise<PickResult> {
  const perm = from === 'camera' ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!perm.granted) return { kind: 'denied' };
  const opts: ImagePicker.ImagePickerOptions = {
    mediaTypes: ['videos'],
    allowsEditing: false,
    videoMaxDuration: VIDEO_MAX_MS / 1000,
    videoQuality: ImagePicker.UIImagePickerControllerQualityType.High,
    // iOS: hand over H.264 instead of HEVC so the clip plays in every browser
    preferredAssetRepresentationMode: ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible,
  };
  const r = from === 'camera' ? await ImagePicker.launchCameraAsync(opts) : await ImagePicker.launchImageLibraryAsync(opts);
  if (r.canceled || !r.assets[0]) return { kind: 'canceled' };
  const a = r.assets[0];
  return {
    kind: 'picked',
    video: {
      uri: a.uri,
      mime: a.mimeType ?? null,
      sizeBytes: a.fileSize ?? null,
      // native pickers report milliseconds
      durationMs: typeof a.duration === 'number' && a.duration > 0 ? Math.round(a.duration) : null,
      width: a.width || null,
      height: a.height || null,
      name: a.fileName ?? a.uri.split('/').pop() ?? 'video.mp4',
      type: a.type ?? null,
    },
  };
}

/** NATIVE: no first-frame poster bytes (expo-video thumbnails are native image refs, not JPEG bytes): skipped. */
export async function videoPoster(_uri: string): Promise<{ jpeg: Uint8Array; uri: string; durationMs: number | null } | null> {
  return null;
}
