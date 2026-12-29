package io.github.renakoni.marktextandroid.app

import android.content.Intent
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import io.github.renakoni.marktextandroid.R
import kotlinx.coroutines.flow.Flow

@Composable
internal fun MarkTextApp(requests: Flow<Intent>) {
    val nav = rememberNavController()
    var sharedText by remember { mutableStateOf("") }
    LaunchedEffect(requests) {
        requests.collect { intent ->
            if (intent.action == Intent.ACTION_SEND && intent.type?.startsWith("text/") == true) {
                sharedText = intent.getStringExtra(Intent.EXTRA_TEXT) ?: return@collect
                nav.navigate("editor") { launchSingleTop = true }
            }
        }
    }
    MaterialTheme(colorScheme = if (isSystemInDarkTheme()) darkColorScheme() else lightColorScheme()) {
        Surface(Modifier.fillMaxSize()) {
            NavHost(nav, startDestination = "home", modifier = Modifier.safeDrawingPadding()) {
                composable("home") {
                    Column(Modifier.padding(24.dp)) {
                        Text(stringResource(R.string.app_name), style = MaterialTheme.typography.headlineLarge)
                        Button(onClick = {
                            sharedText = ""
                            nav.navigate("editor")
                        }) { Text(stringResource(R.string.app_new)) }
                    }
                }
                composable("editor") {
                    Column(Modifier.padding(16.dp)) {
                        TextButton(onClick = { nav.popBackStack() }) { Text(stringResource(R.string.app_home)) }
                        Text(stringResource(R.string.app_untitled), style = MaterialTheme.typography.titleLarge)
                        SelectionContainer {
                            Text(sharedText, modifier = Modifier.verticalScroll(rememberScrollState()))
                        }
                    }
                }
            }
        }
    }
}
