package ru.incomecheck.app;

import android.app.Activity;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.ContactsContract;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Single-contact picker using Android's system ACTION_PICK intent.
 * Does NOT require the broad READ_CONTACTS permission in AndroidManifest.xml:
 * the system grants temporary read access ONLY to the single contact URI chosen by the user.
 */
@CapacitorPlugin(name = "ContactPicker")
public class ContactPickerPlugin extends Plugin {

    @PluginMethod
    public void pickPhoneContact(PluginCall call) {
        try {
            Intent intent = new Intent(
                Intent.ACTION_PICK,
                ContactsContract.CommonDataKinds.Phone.CONTENT_URI
            );
            startActivityForResult(call, intent, "handlePickContactResult");
        } catch (Exception ex) {
            JSObject out = new JSObject();
            out.put("cancelled", true);
            call.resolve(out);
        }
    }

    @ActivityCallback
    private void handlePickContactResult(PluginCall call, ActivityResult result) {
        if (call == null) return;

        JSObject out = new JSObject();
        if (result == null || result.getResultCode() != Activity.RESULT_OK) {
            out.put("cancelled", true);
            call.resolve(out);
            return;
        }

        Intent data = result.getData();
        Uri contactUri = data != null ? data.getData() : null;
        if (contactUri == null) {
            out.put("cancelled", true);
            call.resolve(out);
            return;
        }

        String[] projection = new String[] {
            ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME,
            ContactsContract.CommonDataKinds.Phone.NUMBER
        };

        String name = "";
        String phone = "";

        try (Cursor cursor = getContext().getContentResolver().query(
            contactUri,
            projection,
            null,
            null,
            null
        )) {
            if (cursor != null && cursor.moveToFirst()) {
                int nameIdx = cursor.getColumnIndex(ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME);
                int phoneIdx = cursor.getColumnIndex(ContactsContract.CommonDataKinds.Phone.NUMBER);
                if (nameIdx >= 0) {
                    String rawName = cursor.getString(nameIdx);
                    if (rawName != null) name = rawName.trim();
                }
                if (phoneIdx >= 0) {
                    String rawPhone = cursor.getString(phoneIdx);
                    if (rawPhone != null) phone = rawPhone.trim();
                }
            }
        } catch (Exception ex) {
            out.put("cancelled", true);
            call.resolve(out);
            return;
        }

        if (name.isEmpty() && phone.isEmpty()) {
            out.put("cancelled", true);
            call.resolve(out);
            return;
        }

        out.put("cancelled", false);
        out.put("name", name);
        out.put("phone", phone);
        call.resolve(out);
    }
}
