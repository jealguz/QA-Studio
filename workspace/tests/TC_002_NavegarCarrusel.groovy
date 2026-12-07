import io.appium.java_client.AppiumBy
import io.appium.java_client.android.AndroidDriver
import io.appium.java_client.android.options.UiAutomator2Options
import org.openqa.selenium.By
import java.net.URL

class TC_002_NavegarCarrusel {
    def driver
    def carrusel

    TC_002_NavegarCarrusel(driver) {
        this.driver = driver
        this.carrusel = new CarruselKeywords(driver)
    }

    void ejecutar() {
        assert carrusel.scrollHastaTitulo("Promociones")
    }
}

// --- Arranque generado por QA Groovy Studio ---
def __appiumUrl = System.getenv('APPIUM_URL') ?: 'http://127.0.0.1:4723'
def __serial = System.getenv('TARGET_DEVICE_SERIAL')
def __options = new UiAutomator2Options()
__options.setPlatformName('Android')
__options.setAutomationName('UiAutomator2')
__options.setAppPackage('com.grability.rappi')
if (__serial) {
    __options.setDeviceName(__serial)
}
def __driver = new AndroidDriver(new URL(__appiumUrl), __options)
try {
    new TC_002_NavegarCarrusel(__driver).ejecutar()
    println 'TEST_OK: TC_002_NavegarCarrusel'
} finally {
    __driver.quit()
}
