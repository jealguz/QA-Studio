import io.appium.java_client.AppiumBy
import io.appium.java_client.android.AndroidDriver
import io.appium.java_client.android.options.UiAutomator2Options
import org.openqa.selenium.By
import java.net.URL

class TC_002_NavegarBurguer {
    def driver
    def carrusel

    TC_002_NavegarBurguer(driver) {
        this.driver = driver
        this.carrusel = new CarruselKeywords(driver)
    }

    void ejecutar() {
        // Tap reutilizando objeto: restaurantes
        tapElemento("restaurantes")
        // Paso 2: scrollDown deslizar pantalla hacia abajo
        // Paso 3: scrollDown deslizar pantalla hacia abajo
        // Paso 4: scrollDown deslizar pantalla hacia abajo
        // Paso 5: scrollDown deslizar pantalla hacia abajo
        // Paso 6: scrollDown deslizar pantalla hacia abajo
        // Paso 7: scrollDown deslizar pantalla hacia abajo
        // Paso 8: scrollDown deslizar pantalla hacia abajo
        // Paso 9: waitForText esperar texto "Burguer King (Padre)"
        // Tap reutilizando objeto: Burger King (Padre)
        tapElemento("Burger King (Padre)")
    }
}

// --- Arranque generado por QA Groovy Studio ---
def __appiumUrl = System.getenv('APPIUM_URL') ?: 'http://127.0.0.1:4723'
def __serial = System.getenv('TARGET_DEVICE_SERIAL')
def __appPackage = 'com.grability.rappi'
def __options = new UiAutomator2Options()
__options.setPlatformName('Android')
__options.setAutomationName('UiAutomator2')
__options.setNoReset(true)
__options.setAutoLaunch(false)
__options.setAppPackage(__appPackage)
if (__serial) {
    __options.setDeviceName(__serial)
}
def __driver = new AndroidDriver(new URL(__appiumUrl), __options)
try {
    if (__appPackage) { __driver.activateApp(__appPackage) }
    new TC_002_NavegarBurguer(__driver).ejecutar()
    println 'TEST_OK: TC_002_NavegarBurguer'
} finally {
    __driver.quit()
}
