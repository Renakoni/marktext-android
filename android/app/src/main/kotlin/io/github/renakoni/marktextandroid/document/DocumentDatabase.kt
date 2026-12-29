package io.github.renakoni.marktextandroid.document

import android.content.Context
import android.database.Cursor
import android.database.sqlite.SQLiteDatabaseCorruptException
import androidx.room.Dao
import androidx.room.Database
import androidx.room.Embedded
import androidx.room.Entity
import androidx.room.ForeignKey
import androidx.room.Insert
import androidx.room.PrimaryKey
import androidx.room.Query
import androidx.room.Room
import androidx.room.RoomDatabase
import androidx.room.Upsert
import androidx.sqlite.db.SupportSQLiteDatabase
import androidx.sqlite.db.SupportSQLiteOpenHelper
import androidx.sqlite.db.framework.FrameworkSQLiteOpenHelperFactory
import kotlinx.coroutines.flow.Flow

@Entity(tableName = "documents", primaryKeys = ["id"])
internal class DocumentRow(
    @Embedded val summary: DocumentSummary,
    val token: String?,
    val checksum: ByteArray?,
) {
    init {
        with(summary) {
            require(listOfNotNull(id, title, sourceUri, displayName, accountSession).all { it.indexable() })
        }
    }
}

@Entity(
    tableName = "document_parts",
    primaryKeys = ["documentId", "part"],
    foreignKeys = [ForeignKey(
        entity = DocumentRow::class, parentColumns = ["id"], childColumns = ["documentId"],
        onDelete = ForeignKey.CASCADE, deferred = true,
    )],
)
internal class DocumentPart(val documentId: String, val part: Int, val body: ByteArray)

@Entity(tableName = "legacy_imports")
internal class ImportReceipt(@PrimaryKey val key: String)

@Dao
internal interface DocumentDao {
    @Query("""
        SELECT id, title, kind, updatedAt, sourceUri, createdAt, openedAt, lastSavedAt, pinnedAt, displayName, accountSession
        FROM documents ORDER BY pinnedAt DESC, max(updatedAt, openedAt) DESC, id
    """)
    fun summaries(): Flow<List<DocumentSummary>>

    @Query("SELECT * FROM documents WHERE id = :id")
    fun find(id: String): DocumentRow?

    @Upsert
    fun put(row: DocumentRow)

    @Query("UPDATE documents SET pinnedAt = :at WHERE id = :id")
    fun pin(id: String, at: Long?): Int

    @Query("UPDATE documents SET title = :name, displayName = :name WHERE id = :id AND kind != 'FILE'")
    fun rename(id: String, name: String): Int

    @Query("DELETE FROM documents WHERE id = :id")
    fun remove(id: String): Int

    @Query("""
        UPDATE documents SET sourceUri = :newUri WHERE kind = 'RECOVERY'
        AND sourceUri = :oldUri AND accountSession IS :account
    """)
    fun relocateRecoveries(oldUri: String, newUri: String, account: String?)

    @Query("DELETE FROM documents WHERE id = :id AND token = :token AND kind = 'RECOVERY'")
    fun removeRecovery(id: String, token: String)

    // An edit near the end of a long document should not rewrite its unchanged prefix into WAL.
    @Query("""
        INSERT OR REPLACE INTO document_parts (documentId, part, body)
        SELECT :id, :part, :bytes WHERE NOT EXISTS (
            SELECT 1 FROM document_parts WHERE documentId = :id AND part = :part AND body = :bytes
        )
    """)
    fun putPart(id: String, part: Int, bytes: ByteArray)

    @Query("DELETE FROM document_parts WHERE documentId = :id AND part >= :count")
    fun truncate(id: String, count: Int)

    @Query("SELECT part, body FROM document_parts WHERE documentId = :id ORDER BY part")
    fun parts(id: String): Cursor

    @Query("SELECT EXISTS(SELECT 1 FROM legacy_imports WHERE `key` = :key)")
    fun imported(key: String): Boolean

    @Insert
    fun record(receipt: ImportReceipt)
}

@Database(entities = [DocumentRow::class, DocumentPart::class, ImportReceipt::class], version = 1)
internal abstract class DocumentDatabase : RoomDatabase() {
    abstract fun documents(): DocumentDao

    companion object {
        fun build(context: Context, name: String) =
            Room.databaseBuilder(context.applicationContext, DocumentDatabase::class.java, name)
                .openHelperFactory(PreservingOpenHelper)
                .build()
    }
}

// The platform's default corruption handler deletes the database. Leave the original in place
// and surface the failure, including on first open. A missing migration must also fail closed.
private object PreservingOpenHelper : SupportSQLiteOpenHelper.Factory {
    override fun create(configuration: SupportSQLiteOpenHelper.Configuration): SupportSQLiteOpenHelper {
        val room = configuration.callback
        val callback = object : SupportSQLiteOpenHelper.Callback(room.version) {
            override fun onConfigure(db: SupportSQLiteDatabase) {
                room.onConfigure(db)
                db.execSQL("PRAGMA synchronous = FULL")
            }
            override fun onCreate(db: SupportSQLiteDatabase) = room.onCreate(db)
            override fun onUpgrade(db: SupportSQLiteDatabase, oldVersion: Int, newVersion: Int) =
                room.onUpgrade(db, oldVersion, newVersion)
            override fun onDowngrade(db: SupportSQLiteDatabase, oldVersion: Int, newVersion: Int) =
                room.onDowngrade(db, oldVersion, newVersion)
            override fun onOpen(db: SupportSQLiteDatabase) = room.onOpen(db)
            override fun onCorruption(db: SupportSQLiteDatabase) {
                throw SQLiteDatabaseCorruptException("Document database is unreadable")
            }
        }
        return FrameworkSQLiteOpenHelperFactory().create(
            SupportSQLiteOpenHelper.Configuration.builder(configuration.context)
                .name(configuration.name).callback(callback).build(),
        )
    }
}
