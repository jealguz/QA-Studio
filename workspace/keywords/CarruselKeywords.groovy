import io.appium.java_client.AppiumBy

class CarruselKeywords {
    def driver

    CarruselKeywords(driver) {
        this.driver = driver
    }

    boolean scrollHastaTitulo(String titulo, int maxIntentos = 8) {
        for (int i = 0; i < maxIntentos; i++) {
            def encontrados = driver.findElements(
                AppiumBy.androidUIAutomator(
                    "new UiSelector().textContains(\"${titulo}\")"
                )
            )
            if (encontrados && !encontrados.isEmpty()) {
                return true
            }
            def size = driver.manage().window().getSize()
            int startX = (int) (size.width * 0.8)
            int endX = (int) (size.width * 0.2)
            int y = (int) (size.height * 0.5)
            driver.swipe(startX, y, endX, y, 400)
        }
        return false
    }
}
