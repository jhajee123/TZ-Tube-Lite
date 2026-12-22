package dev.cobalt.media;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;

/**
 * Hardware-first decoder policy for low-RAM Full HD TVs.
 * Places hardware-accelerated decoders ahead of software decoders and omits
 * redundant software video decoders whenever a hardware decoder exists for
 * the same MIME type, while preserving software fallback if no hardware
 * decoder is present.
 */
public final class MediaCodecPolicy {
  private MediaCodecPolicy() {}

  public static MediaCodecUtil.CodecCapabilityInfo[] filterAndPrioritize(
      MediaCodecUtil.CodecCapabilityInfo[] input) {
    if (input == null || input.length == 0) {
      return input;
    }

    Set<String> videoMimesWithHw = new HashSet<>();
    for (MediaCodecUtil.CodecCapabilityInfo info : input) {
      if (info == null) continue;
      String mime = info.getMimeType();
      if (mime != null && mime.toLowerCase(Locale.US).startsWith("video/") && !info.isSoftware()) {
        videoMimesWithHw.add(mime.toLowerCase(Locale.US));
      }
    }

    List<MediaCodecUtil.CodecCapabilityInfo> hwAndAudio = new ArrayList<>(input.length);
    List<MediaCodecUtil.CodecCapabilityInfo> swFallback = new ArrayList<>();

    for (MediaCodecUtil.CodecCapabilityInfo info : input) {
      if (info == null) continue;
      String mime = info.getMimeType();
      String lowerMime = mime != null ? mime.toLowerCase(Locale.US) : "";
      boolean isVideo = lowerMime.startsWith("video/");
      if (!isVideo) {
        hwAndAudio.add(info);
        continue;
      }
      if (!info.isSoftware()) {
        hwAndAudio.add(info);
      } else if (!videoMimesWithHw.contains(lowerMime)) {
        // Preserve software fallback only when no hardware decoder exists for this MIME type.
        swFallback.add(info);
      }
    }

    List<MediaCodecUtil.CodecCapabilityInfo> merged =
        new ArrayList<>(hwAndAudio.size() + swFallback.size());
    merged.addAll(hwAndAudio);
    merged.addAll(swFallback);
    return merged.toArray(new MediaCodecUtil.CodecCapabilityInfo[0]);
  }
}
