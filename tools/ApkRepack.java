import java.io.*;
import java.nio.file.*;
import java.util.*;
import java.util.zip.*;

public class ApkRepack {
  public static void main(String[] args) throws Exception {
    // args: baseApk outApk compressSo manifest dexDir soFile uJs abiDir resSrcDir [mode]
    // mode: "preopt" (replace icons/banners before aapt2 optimize) or "final"
    String mode = args[0];
    if ("preopt".equals(mode)) {
      String inApk = args[1];
      String outApk = args[2];
      Path resSrcDir = Paths.get(args[3]);
      replaceIcons(inApk, outApk, resSrcDir);
      return;
    }

    String baseApk = args[1];
    String outApk = args[2];
    boolean compressSo = Boolean.parseBoolean(args[3]);
    Path manifest = Paths.get(args[4]);
    Path dex1 = Paths.get(args[5]);
    Path dex2 = Paths.get(args[6]);
    Path dex3 = Paths.get(args[7]);
    Path soFile = Paths.get(args[8]);
    Path uJs = Paths.get(args[9]);
    String abiDir = args[10];

    Set<String> skip =
        new HashSet<>(
            Arrays.asList(
                "lib/" + abiDir + "/libchrome_crashpad_handler.so",
                "lib/" + abiDir + "/libchrobalt.so",
                "AndroidManifest.xml",
                "classes.dex",
                "classes2.dex",
                "classes3.dex",
                "assets/cobalt_logo_1024.png",
                "assets/images/black_skybox_android_xr_scenecore.exr"));

    try (ZipFile src = new ZipFile(baseApk);
        ZipOutputStream zos =
            new ZipOutputStream(new BufferedOutputStream(new FileOutputStream(outApk)))) {
      zos.setLevel(Deflater.BEST_COMPRESSION);
      Enumeration<? extends ZipEntry> entries = src.entries();
      byte[] buf = new byte[65536];
      while (entries.hasMoreElements()) {
        ZipEntry e = entries.nextElement();
        String name = e.getName();
        if (name.startsWith("META-INF/")
            || name.startsWith("play-services-")
            || skip.contains(name)) {
          continue;
        }
        byte[] data = readEntryBytes(src, e, buf);
        boolean store = (e.getMethod() == ZipEntry.STORED);
        writeEntry(zos, name, data, store);
      }

      writeEntry(zos, "AndroidManifest.xml", Files.readAllBytes(manifest), false);
      writeEntry(zos, "classes.dex", Files.readAllBytes(dex1), false);
      writeEntry(zos, "classes2.dex", Files.readAllBytes(dex2), false);
      writeEntry(zos, "classes3.dex", Files.readAllBytes(dex3), false);
      writeEntry(zos, "lib/" + abiDir + "/libchrobalt.so", Files.readAllBytes(soFile), !compressSo);
      writeEntry(zos, "assets/u.js", Files.readAllBytes(uJs), false);
      if (args.length > 11 && args[11] != null && !args[11].isEmpty() && !"-".equals(args[11])) {
        Path defaultBackup = Paths.get(args[11]);
        if (Files.isRegularFile(defaultBackup)) {
          writeEntry(zos, "assets/default_backup.json", Files.readAllBytes(defaultBackup), false);
        }
      }
      if (args.length > 12 && args[12] != null && !args[12].isEmpty()) {
        Path noticeDir = Paths.get(args[12]);
        for (String noticeFile : new String[] {"LICENSE", "APACHE-2.0.txt", "THIRD_PARTY_LICENSES.md"}) {
          Path p = noticeDir.resolve(noticeFile);
          if (!Files.isRegularFile(p)) {
            throw new FileNotFoundException("Required licence notice missing: " + p);
          }
          writeEntry(zos, "assets/" + noticeFile, Files.readAllBytes(p), false);
        }
      }
    }
  }

  private static void replaceIcons(String inApk, String outApk, Path resSrcDir) throws Exception {
    Map<String, Path> overrides = new HashMap<>();
    try (var stream = Files.walk(resSrcDir)) {
      stream
          .filter(Files::isRegularFile)
          .forEach(
              p -> {
                String rel = "res/" + resSrcDir.relativize(p).toString().replace('\\', '/');
                overrides.put(rel, p);
              });
    }

    try (ZipFile src = new ZipFile(inApk);
        ZipOutputStream zos =
            new ZipOutputStream(new BufferedOutputStream(new FileOutputStream(outApk)))) {
      zos.setLevel(Deflater.BEST_COMPRESSION);
      Enumeration<? extends ZipEntry> entries = src.entries();
      byte[] buf = new byte[65536];
      while (entries.hasMoreElements()) {
        ZipEntry e = entries.nextElement();
        String name = e.getName();
        byte[] data;
        if (overrides.containsKey(name)) {
          data = Files.readAllBytes(overrides.get(name));
        } else {
          data = readEntryBytes(src, e, buf);
        }
        boolean store = (e.getMethod() == ZipEntry.STORED);
        writeEntry(zos, name, data, store);
      }
    }
  }

  private static byte[] readEntryBytes(ZipFile src, ZipEntry e, byte[] buf) throws IOException {
    try (InputStream is = src.getInputStream(e);
        ByteArrayOutputStream baos = new ByteArrayOutputStream()) {
      int n;
      while ((n = is.read(buf)) != -1) baos.write(buf, 0, n);
      return baos.toByteArray();
    }
  }

  private static void writeEntry(ZipOutputStream zos, String name, byte[] data, boolean store)
      throws IOException {
    ZipEntry ne = new ZipEntry(name);
    if (store) {
      ne.setMethod(ZipEntry.STORED);
      ne.setSize(data.length);
      ne.setCompressedSize(data.length);
      CRC32 crc = new CRC32();
      crc.update(data);
      ne.setCrc(crc.getValue());
    } else {
      ne.setMethod(ZipEntry.DEFLATED);
    }
    zos.putNextEntry(ne);
    zos.write(data);
    zos.closeEntry();
  }
}
