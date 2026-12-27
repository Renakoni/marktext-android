package io.github.renakoni.marktextandroid;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;

import android.content.Context;
import android.database.Cursor;
import android.util.Base64;
import androidx.annotation.NonNull;
import androidx.room.Dao;
import androidx.room.Database;
import androidx.room.Entity;
import androidx.room.Insert;
import androidx.room.OnConflictStrategy;
import androidx.room.PrimaryKey;
import androidx.room.Query;
import androidx.room.Room;
import androidx.room.RoomDatabase;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.Iterator;
import java.util.List;
import java.util.UUID;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;

/** Test-only schema. Each run uses a fresh file and never accesses application drafts. */
@RunWith(AndroidJUnit4.class)
public class DraftRoomInstrumentationTest {
    // Keep individual rows small enough for CursorWindow. No limit on document length.
    private static final int CHUNK = 128 * 1024;
    private final Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
    private final String name = "draft-test-" + UUID.randomUUID() + ".db";
    private DraftDatabase db;

    @Entity
    public static class Header {
        @PrimaryKey @NonNull public String id = "";
        @NonNull public String metadata = "";
        public int bytes;
    }

    @Entity(primaryKeys = { "id", "ordinal" })
    public static class Part {
        @NonNull public String id = "";
        public int ordinal;
        @NonNull public byte[] body = new byte[0];
    }

    @Entity
    public static class Migration {
        @PrimaryKey public int version = 1;
    }

    @Dao
    public interface Drafts {
        @Query("SELECT * FROM Header ORDER BY id") List<Header> list();
        @Query("SELECT * FROM Header WHERE id = :id") Header header(String id);
        @Query("SELECT body FROM Part WHERE id = :id ORDER BY ordinal") Cursor body(String id);
        @Query("DELETE FROM Part WHERE id = :id") void clearBody(String id);
        @Insert(onConflict = OnConflictStrategy.REPLACE) void put(Header header);
        @Insert void append(Part part);
        @Query("SELECT EXISTS(SELECT 1 FROM Migration WHERE version = 1)") boolean active();
        @Insert void activate(Migration migration);
    }

    @Database(entities = { Header.class, Part.class, Migration.class }, version = 1, exportSchema = false)
    public abstract static class DraftDatabase extends RoomDatabase {
        public abstract Drafts drafts();
    }

    @Before
    public void reopen() {
        if (db != null) db.close();
        db = Room.databaseBuilder(context, DraftDatabase.class, name).build();
    }

    @After
    public void cleanUp() {
        db.close();
        context.deleteDatabase(name);
    }

    private static JSONObject draft(String id, String text) throws JSONException {
        return new JSONObject().put("id", id).put("displayName", "Untitled-7")
            .put("createdAt", "2026-06-10T09:00:00.000Z").put("updatedAt", "2026-06-20T12:00:00.000Z")
            .put("lastSavedAt", JSONObject.NULL).put("markdown", text);
    }

    // Called inside the same transaction as the other edits to this version.
    private void replace(JSONObject record) throws JSONException {
        Header header = new Header();
        header.id = record.getString("id");
        JSONObject metadata = new JSONObject();
        for (Iterator<String> keys = record.keys(); keys.hasNext();) {
            String key = keys.next();
            if (!key.equals("markdown")) metadata.put(key, record.get(key));
        }
        byte[] bytes = record.getString("markdown").getBytes(StandardCharsets.UTF_8);
        header.metadata = metadata.toString();
        header.bytes = bytes.length;
        Drafts drafts = db.drafts();
        drafts.put(header);
        drafts.clearBody(header.id);
        for (int start = 0; start < bytes.length; start += CHUNK) {
            Part part = new Part();
            part.id = header.id;
            part.ordinal = start / CHUNK;
            part.body = Arrays.copyOfRange(bytes, start, Math.min(bytes.length, start + CHUNK));
            drafts.append(part);
        }
    }

    private JSONObject read(Header header) throws JSONException {
        byte[] bytes = new byte[header.bytes];
        int offset = 0;
        try (Cursor cursor = db.drafts().body(header.id)) {
            while (cursor.moveToNext()) {
                byte[] part = cursor.getBlob(0);
                System.arraycopy(part, 0, bytes, offset, part.length);
                offset += part.length;
            }
        }
        assertEquals(header.bytes, offset);
        return new JSONObject(header.metadata).put("markdown", new String(bytes, StandardCharsets.UTF_8));
    }

    private enum Stop { COPY, VERIFY, ACTIVATE, NONE }
    private static class InjectedAbort extends RuntimeException {}

    private void importOnce(JSONArray source, Stop stop) {
        db.runInTransaction(() -> {
            if (db.drafts().active()) return null;
            for (int i = 0; i < source.length(); i++) {
                replace(source.getJSONObject(i));
                if (stop == Stop.COPY) throw new InjectedAbort();
            }
            assertEquals(source.length(), db.drafts().list().size());
            for (int i = 0; i < source.length(); i++) {
                JSONObject original = source.getJSONObject(i);
                assertEquals(original.toString(), read(db.drafts().header(original.getString("id"))).toString());
            }
            if (stop == Stop.VERIFY) throw new InjectedAbort();
            db.drafts().activate(new Migration());
            if (stop == Stop.ACTIVATE) throw new InjectedAbort();
            return null;
        });
    }

    @Test
    public void interruptedImportRetriesAndReverseExportKeepsNewEdits() throws JSONException {
        JSONArray source = new JSONArray()
            .put(draft("android-recovery:content://test/hidden", "\uFEFF# 山路\r\n\r\n尾部  \r\n"))
            .put(draft("empty", "")).put(draft("numbered", " \t\r\n"));
        String original = source.toString();
        for (Stop stop : new Stop[] { Stop.COPY, Stop.VERIFY, Stop.ACTIVATE }) {
            assertThrows(InjectedAbort.class, () -> importOnce(source, stop));
            reopen();
            assertFalse(db.drafts().active());
            assertTrue(db.drafts().list().isEmpty());
            assertEquals(original, source.toString());
        }
        importOnce(source, Stop.NONE);
        reopen();
        assertTrue(db.drafts().active());
        JSONObject edited = draft("empty", "重开后修改 🚲\r\n");
        db.runInTransaction(() -> { replace(edited); return null; });
        reopen();
        importOnce(source, Stop.NONE);
        JSONArray exported = new JSONArray();
        for (Header header : db.drafts().list()) exported.put(read(header));
        assertEquals(original, source.toString());
        assertEquals(new JSONArray(original).put(1, edited).toString(), exported.toString());
    }

    @Test
    public void metadataAndSmallEditsStayIndependentOfLargeInlineImages() throws JSONException {
        byte[] padding = new byte[4_800_000];
        Arrays.fill(padding, (byte) ' ');
        String svg = "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"1\" height=\"1\">"
            + new String(padding, StandardCharsets.UTF_8) + "</svg>";
        String text = "# 大稿\r\n\r\n![photo](data:image/svg+xml;base64,"
            + Base64.encodeToString(svg.getBytes(StandardCharsets.UTF_8), Base64.NO_WRAP) + ")\r\n尾 🚲\r\n";
        db.runInTransaction(() -> {
            replace(draft("large", text));
            replace(draft("small", "before"));
            return null;
        });
        reopen();
        List<Header> headers = db.drafts().list();
        assertEquals(2, headers.size());
        assertTrue(headers.get(0).bytes > 6 * 1024 * 1024);
        assertFalse(new JSONObject(headers.get(0).metadata).has("markdown"));
        db.runInTransaction(() -> { replace(draft("small", "after")); return null; });
        assertThrows(InjectedAbort.class, () -> db.runInTransaction(() -> {
            db.drafts().clearBody("large");
            throw new InjectedAbort();
        }));
        reopen();
        assertEquals("after", read(db.drafts().header("small")).getString("markdown"));
        assertTrue(text.equals(read(db.drafts().header("large")).getString("markdown")));
    }
}
