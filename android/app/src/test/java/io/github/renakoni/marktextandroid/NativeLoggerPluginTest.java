package io.github.renakoni.marktextandroid;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.zip.ZipFile;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

public class NativeLoggerPluginTest {
    @Rule
    public TemporaryFolder temporaryFolder = new TemporaryFolder();

    @Test
    public void sameDayUpgradeExportsOnlyCurrentDiagnostics() throws IOException {
        File logs = temporaryFolder.newFolder("logs");
        File legacy = new File(logs, "marktext-android-2026-06-20.log");
        Files.write(legacy.toPath(), "content://test/previous".getBytes(StandardCharsets.UTF_8));
        Files.write(new File(logs, "marktext-android-v3-private.log").toPath(), "unrelated".getBytes(StandardCharsets.UTF_8));
        String current = "marktext-android-v3-2026-06-20.log";
        Files.write(new File(logs, current).toPath(), "draft save failed".getBytes(StandardCharsets.UTF_8));

        File archive = temporaryFolder.newFile("diagnostics.zip");
        assertEquals(3, NativeLoggerPlugin.writeLogZip(archive, logs, "androidApi=35", "{}"));
        try (ZipFile zip = new ZipFile(archive)) {
            assertEquals(3, zip.size());
            assertNotNull(zip.getEntry("manifest.txt"));
            assertNotNull(zip.getEntry("native/" + current));
            assertNotNull(zip.getEntry("web/debug-logs.jsonl"));
        }
        assertTrue(legacy.exists());
    }
}
