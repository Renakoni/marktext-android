package io.github.renakoni.marktextandroid;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

final class DiagnosticArchive {
    private static final String LOG_PREFIX = "marktext-android-v3-";

    private DiagnosticArchive() {}

    static int writeLogZip(File outputFile, File logDirectory, String info, String webLogs) throws IOException {
        int fileCount = 1;
        try (ZipOutputStream zip = new ZipOutputStream(new FileOutputStream(outputFile))) {
            writeTextEntry(zip, "manifest.txt", info);
            File[] logFiles = logDirectory.listFiles();
            if (logFiles != null) {
                Arrays.sort(logFiles, (left, right) -> left.getName().compareTo(right.getName()));
                for (File logFile : logFiles) {
                    // Pre-v3 files may contain document names or raw provider errors.
                    if (logFile.isFile() && logFile.getName().matches(LOG_PREFIX + "\\d{4}-\\d{2}-\\d{2}\\.log")) {
                        writeFileEntry(zip, logFile, "native/" + logFile.getName());
                        fileCount += 1;
                    }
                }
            }

            if (webLogs != null && webLogs.trim().length() > 0) {
                writeTextEntry(zip, "web/debug-logs.jsonl", webLogs);
                fileCount += 1;
            }
        }
        return fileCount;
    }

    private static void writeTextEntry(ZipOutputStream zip, String name, String content) throws IOException {
        byte[] bytes = content.getBytes(StandardCharsets.UTF_8);
        ZipEntry entry = new ZipEntry(name);
        zip.putNextEntry(entry);
        zip.write(bytes);
        zip.closeEntry();
    }

    private static void writeFileEntry(ZipOutputStream zip, File file, String name) throws IOException {
        ZipEntry entry = new ZipEntry(name);
        zip.putNextEntry(entry);
        try (FileInputStream input = new FileInputStream(file)) {
            byte[] buffer = new byte[8192];
            int read;
            while ((read = input.read(buffer)) != -1) {
                zip.write(buffer, 0, read);
            }
        }
        zip.closeEntry();
    }
}
