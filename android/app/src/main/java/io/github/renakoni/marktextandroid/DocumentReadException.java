package io.github.renakoni.marktextandroid;

/** Checked failure with a stable code for the native storage layer. */
class DocumentReadException extends Exception {

    final String code;

    DocumentReadException(String code, String message) {
        super(message);
        this.code = code;
    }
}
