# Activar Mercado Pago Checkout Pro en Mistikax

La integración para Perú (PEN) está implementada. Guarda el pedido, abre Checkout Pro y confirma el cobro desde el servidor, mediante el retorno del comprador o un webhook firmado. Conserva transferencia y contraentrega. Completa estos pasos para conectar tu cuenta; el código no contiene credenciales ni realiza pagos de demostración automáticamente.

## 1. Instalación y base de datos

El SDK oficial `mercadopago@3.6.2` ya está fijado en `package.json` y `pnpm-lock.yaml`:

```powershell
pnpm install
```

Antes de habilitar los pagos, aplica **una sola vez** `drizzle/0012_mercadopago_checkout_pro.sql` a tu proyecto Supabase:

1. Abre tu proyecto en Supabase y entra en **SQL Editor**.
2. Crea una consulta y pega el contenido completo de ese archivo.
3. Ejecútala. Añade el método `mercadopago` y la tabla `order_payments`, con RLS y sin acceso desde clientes públicos.

La migración está preparada en el repositorio; no se ejecutó contra tu base compartida. Si ya gestionas todas las migraciones con Drizzle, usa tu procedimiento habitual en lugar de ejecutar este archivo manualmente. No mezcles ambos procedimientos ni vuelvas a ejecutar la migración después de aplicarla.

Verificación de lectura en SQL Editor:

```sql
select to_regclass('public.order_payments') as payment_table;
select enum_range(null::public.payment_method);
```

Debes ver `order_payments` y `mercadopago` entre los métodos.

## 2. Cuenta y credenciales: pasos manuales en Mercado Pago

1. Ingresa a [Tus integraciones](https://www.mercadopago.com.pe/developers/panel/app) con tu cuenta peruana.
2. Crea una aplicación para Mistikax. Elige pagos online y **Checkout Pro**, usando la integración con **Preferences API** si aparecen varias opciones. Esta implementación crea `/checkout/preferences`.
3. Para la primera prueba, abre las **credenciales de prueba** de esa aplicación y copia el **Access Token**. Usa las credenciales que emite el panel, sin cambiar su prefijo.
4. En **Webhooks**, configura la URL pública indicada en la siguiente sección y activa el evento **Pagos / payment**.
5. Copia la **clave secreta de firma** del webhook. No es el Access Token, la Public Key ni el Client Secret.

Este checkout redirige al comprador: no necesita Public Key, un SDK React ni datos de tarjeta en Mistikax. El MCP de Mercado Pago es opcional.

Añade estas variables a tu `.env` existente, conservando las de Supabase y `CART_COOKIE_SECRET`:

```dotenv
MP_ENABLED=true
MP_ACCESS_TOKEN=PEGA_EL_ACCESS_TOKEN_DEL_PANEL
MP_WEBHOOK_SECRET=PEGA_LA_CLAVE_DE_FIRMA_DEL_WEBHOOK
MP_APP_URL=https://TU_DOMINIO_PUBLICO
MP_MODE=test
```

`MP_MODE=test` comprueba que las confirmaciones correspondan a pagos de prueba. **No convierte una credencial de producción en una credencial de prueba.** El tipo de transacción lo determinan las credenciales utilizadas; el host de la API es el mismo.

Las variables `MP_*` son privadas del servidor. No uses el prefijo `NEXT_PUBLIC_`, no las pegues en un chat y no subas `.env` al repositorio. Las claves del webhook y del Access Token deben corresponder a la misma aplicación y modalidad de prueba o producción.

## 3. URL pública y ejecución del servidor

Mercado Pago necesita llegar a tu app por HTTPS. Para trabajar en tu computadora, usa una URL de túnel, por ejemplo con ngrok instalado:

```powershell
pnpm dev
```

En otra terminal:

```powershell
ngrok http 3000
```

Si ngrok entrega `https://ejemplo.ngrok-free.app`, configura:

```dotenv
MP_APP_URL=https://ejemplo.ngrok-free.app
```

En el panel de Mercado Pago, registra:

```text
https://ejemplo.ngrok-free.app/api/payments/mercadopago/webhook
```

Abre la tienda desde esa misma URL pública y reinicia `pnpm dev` después de cambiar `.env`. Si el túnel cambia de dominio, actualiza ambas configuraciones. Para despliegue, usa el dominio HTTPS definitivo y las mismas variables en el alojamiento.

La app construye las URLs de éxito, pendiente y rechazo automáticamente hacia `/api/payments/mercadopago/return`; no necesitas copiarlas al formulario del checkout. `MP_APP_URL` debe ser un origen HTTPS público, sin credenciales. Si falta alguna variable o está deshabilitada la conexión, el checkout conserva los métodos manuales y oculta Mercado Pago.

## 4. Activar el botón en la tienda

1. Entra al admin de Mistikax: **Configuración → Pagos**.
2. Activa **Mercado Pago · Yape y tarjetas** y guarda.
3. Agrega un producto con stock al carrito y ve a **Finalizar compra**.
4. Elige **Mercado Pago · Yape o tarjeta**, completa tus datos y pulsa **Pagar con Mercado Pago**.

El total mostrado incluye el envío. Si hay cupón, el servidor valida el descuento y envía el total definitivo a Mercado Pago. Los medios disponibles, incluido Yape, dependen de lo que Mercado Pago habilite para tu cuenta y esa compra; Mistikax no fuerza un medio que el proveedor no ofrezca.

## 5. Confirmación y webhook

| Ruta o archivo                      | Función                                                                         |
| ----------------------------------- | ------------------------------------------------------------------------------- |
| `src/features/checkout/actions.ts`  | Valida carrito y crea el pedido pendiente con reserva de stock.                 |
| `src/features/payments/checkout.ts` | Reutiliza o crea la preferencia bajo bloqueo del pedido.                        |
| `/api/payments/mercadopago/webhook` | Valida la firma oficial y consulta el pago por su ID firmado.                   |
| `/api/payments/mercadopago/return`  | Verifica el cobro al volver del checkout; ignora el estado indicado por la URL. |
| `/checkout/success`                 | Muestra el pedido y permite continuar el pago o actualizar su estado.           |

Para aprobar un pedido deben coincidir su referencia, monto, moneda PEN, vendedor y modalidad de prueba/producción. Las notificaciones repetidas no vuelven a descontar stock ni agregan otra transición a pagado. El webhook responde con error si no puede guardar la confirmación, para que Mercado Pago vuelva a enviarla.

Si el navegador se cierra antes de volver, el webhook puede completar la confirmación. El comprador también puede pulsar **Actualizar estado del pago** en su enlace privado del pedido. Si falla la creación del checkout, el pedido queda guardado y se ofrece un reintento; no hay que volver a crear la compra.

## 6. Probar antes de cobrar

Usa las cuentas y datos de prueba que indique el panel de tu aplicación. Si el flujo pide iniciar sesión, utiliza un comprador de prueba distinto del vendedor; evita mezclar tu sesión real con la prueba. Abre el checkout en incógnito.

Consulta los [datos oficiales para compras de prueba](https://www.mercadopago.com.pe/developers/es/docs/checkout-pro-preferences/integration-test/test-purchases). Como referencia para Perú: Visa `4009 1753 3280 6176`, titular `APRO` para aprobación o `FUND` para fondos insuficientes. Completa vencimiento, documento y código de seguridad según esa documentación vigente.

Comprueba estos casos:

- **Aprobado:** la confirmación muestra pago aprobado y el admin cambia de pendiente a pagado con un único evento de historial.
- **Rechazado o pendiente:** el pedido sigue pendiente; no debe mostrarse como pagado.
- **Reintento:** volver al pago reutiliza el mismo pedido y enlace vigente.
- **Sin retorno del comprador:** el webhook confirma el pedido desde el servidor.
- **Entrega de notificación fallida:** revisa el historial de Webhooks en Mercado Pago y reenvía la notificación después de corregir la conexión.

Una prueba de Yape en Checkout Pro puede quedar pendiente, según el flujo de prueba del proveedor. Para comprobar una aprobación completa de esta integración, utiliza también tarjeta de prueba. No se ha efectuado una transacción contra tu cuenta desde este cambio.

Pruebas locales del código, sin cobros ni acceso al proveedor:

```powershell
pnpm test
pnpm typecheck
pnpm lint
pnpm build
```

## 7. Realizar una transacción con dinero real

1. Completa las validaciones que solicite Mercado Pago para habilitar cobros en tu cuenta.
2. Sustituye `MP_ACCESS_TOKEN` por el de **Producción** y usa la clave de firma del webhook correspondiente.
3. Cambia `MP_MODE=live`, conserva `MP_ENABLED=true` y reinicia o vuelve a desplegar la app.
4. Revisa el total y realiza una compra pequeña con un medio real habilitado. Esa operación mueve dinero real y puede tener comisión.
5. Confirma el ID de operación tanto en Mercado Pago como en el pedido del admin.

Para devolver esa compra, haz la devolución desde Mercado Pago. La integración registra la actualización del pago; después puedes cancelar el pedido desde Mistikax cuando corresponda. Cancelar un pedido en Mistikax no realiza una devolución bancaria.

## 8. Límites y resolución de problemas

| Situación                       | Qué revisar                                                                                                                             |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| No aparece Mercado Pago         | Migración aplicada, variables completas, `MP_ENABLED=true`, HTTPS público, proceso reiniciado y opción activa en Configuración → Pagos. |
| Regresa pero sigue pendiente    | Pulsa Actualizar estado; revisa webhook, credenciales, `MP_MODE` y conectividad a Supabase.                                             |
| Webhook devuelve 401            | Clave de firma de la aplicación correcta y cabeceras originales conservadas por el alojamiento. Un POST manual sin firma debe fallar.   |
| Webhook devuelve 503            | La conexión está deshabilitada, Mercado Pago no respondió o no se pudo persistir el pago. Corrige y reenvía la notificación.            |
| No aparece Yape en Mercado Pago | Comprueba disponibilidad para tu cuenta y compra. No depende de un QR personal cargado en Mistikax.                                     |
| Link de pago vencido            | Los enlaces duran 23 horas; contacta al comercio. No se genera automáticamente otra preferencia para el mismo pedido.                   |

Los pedidos pendientes conservan la reserva de stock existente en la app. Este cambio no añade un proceso de caducidad automática. Un pedido con enlace activo o cobro pendiente no se cancela desde el admin mientras todavía pueda recibir un pago. Si el enlace venció y no hay un cobro en curso, puede cancelarse y restaurar stock. Los pagos devueltos, en disputa o con contracargo necesitan seguimiento manual; una confirmación tardía no reabre un pedido cancelado.

El enlace privado del pedido dura 24 horas. Conserva `CART_COOKIE_SECRET` estable entre reinicios y despliegues para que siga siendo válido. El estado del pago y el de preparación/entrega del pedido son distintos; revisa ambos antes de enviar.

## 9. Referencias y siguiente paso

1. Configura y comprueba el [webhook oficial](https://www.mercadopago.com.pe/developers/es/docs/your-integrations/notifications/webhooks).
2. Ejecuta una [compra de prueba](https://www.mercadopago.com.pe/developers/es/docs/checkout-pro-preferences/integration-test/test-purchases).
3. Revisa la integración y los requisitos de [salida a producción](https://www.mercadopago.com.pe/developers/es/docs/checkout-pro-preferences/integration-test/go-to-production) antes de usar credenciales reales.

La skill oficial `mp-integrate` quedó instalada en tu usuario de Codex y estará disponible para invocarla en el siguiente turno. No se conectó el MCP ni se modificó tu cuenta de Mercado Pago.
