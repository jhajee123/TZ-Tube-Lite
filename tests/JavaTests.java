import dev.cobalt.coat.TzTubeStore;
import dev.cobalt.media.MediaCodecPolicy;
import dev.cobalt.media.MediaCodecUtil;

public class JavaTests {
  static class FakeCodec extends MediaCodecUtil.CodecCapabilityInfo {
    private final String mime;
    private final String name;
    private final boolean sw;

    FakeCodec(String mime, String name, boolean sw) {
      this.mime = mime;
      this.name = name;
      this.sw = sw;
    }

    @Override
    public String getMimeType() {
      return mime;
    }

    @Override
    public String getDecoderName() {
      return name;
    }

    @Override
    public boolean isSoftware() {
      return sw;
    }
  }

  public static void main(String[] args) {
    // 1. MediaCodecPolicy hardware-first & fallback test
    MediaCodecUtil.CodecCapabilityInfo[] input =
        new MediaCodecUtil.CodecCapabilityInfo[] {
          new FakeCodec("video/avc", "c2.android.avc.decoder", true),
          new FakeCodec("video/avc", "c2.mtk.avc.decoder", false),
          new FakeCodec("video/x-vnd.on2.vp9", "c2.android.vp9.decoder", true),
          new FakeCodec("video/x-vnd.on2.vp9", "c2.mtk.vp9.decoder", false),
          new FakeCodec("video/av01", "c2.android.av1.decoder", true), // no HW AV1 -> keep SW fallback
          new FakeCodec("audio/mp4a-latm", "c2.android.aac.decoder", true) // audio kept
        };

    MediaCodecUtil.CodecCapabilityInfo[] out = MediaCodecPolicy.filterAndPrioritize(input);
    if (out.length != 4) {
      throw new AssertionError("Expected 4 codecs (HW avc, HW vp9, AAC, SW av1 fallback), got " + out.length);
    }
    if (out[0].isSoftware() || !"c2.mtk.avc.decoder".equals(out[0].getDecoderName())) {
      throw new AssertionError("Expected HW AVC first, got " + out[0].getDecoderName());
    }
    if (out[1].isSoftware() || !"c2.mtk.vp9.decoder".equals(out[1].getDecoderName())) {
      throw new AssertionError("Expected HW VP9 second, got " + out[1].getDecoderName());
    }
    if (!"c2.android.av1.decoder".equals(out[3].getDecoderName())) {
      throw new AssertionError("Expected SW AV1 fallback last, got " + out[3].getDecoderName());
    }

    // 2. Canonical channel ID extraction
    String cid1 = TzTubeStore.extractChannelId("https://www.youtube.com/channel/UC_x5XG1OV2P6uZZ5FSM9Ttw/videos");
    if (!"UC_x5XG1OV2P6uZZ5FSM9Ttw".equals(cid1)) {
      throw new AssertionError("Unexpected channel ID: " + cid1);
    }
    String cid2 = TzTubeStore.extractChannelId("UC_x5XG1OV2P6uZZ5FSM9Ttw");
    if (!"UC_x5XG1OV2P6uZZ5FSM9Ttw".equals(cid2)) {
      throw new AssertionError("Unexpected bare channel ID: " + cid2);
    }
    if (!"".equals(TzTubeStore.extractChannelId("not-a-channel"))) {
      throw new AssertionError("Invalid channel ID should return empty");
    }

    System.out.println("PASS: JavaTests (MediaCodecPolicy & canonical ID extraction)");
  }
}
