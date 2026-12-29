package io.github.renakoni.marktextandroid

import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.viewModels
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import io.github.renakoni.marktextandroid.app.MarkTextApp
import io.github.renakoni.marktextandroid.app.WorkspaceModel

class MainActivity : ComponentActivity() {
    internal val workspace by viewModels<WorkspaceModel>()

    override fun onCreate(savedInstanceState: Bundle?) {
        installSplashScreen()
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        if (savedInstanceState == null) receive(intent)
        setContent { MarkTextApp(workspace) }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        receive(intent)
    }

    private fun receive(intent: Intent) {
        if (IncomingIntentParser.isIncomingAction(intent.action)) workspace.receive(intent)
    }

    override fun onResume() {
        super.onResume()
        workspace.files?.onResume()
    }

    override fun onPause() {
        workspace.saveInBackground()
        super.onPause()
    }
}
