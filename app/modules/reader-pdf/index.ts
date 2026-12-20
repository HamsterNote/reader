import { requireNativeView, requireOptionalNativeModule } from 'expo'
import type { ComponentType } from 'react'
import type { ViewProps } from 'react-native'
import type { PdfCommand, PdfEvent } from '../../../src/nativePdf/contracts'
import type { nativeSelectionConfiguration } from '../../../src/nativePdf/selection'

type NativeOcrModule = {
  recognizePage?: (imageBase64: string) => Promise<readonly unknown[]>
}
export const readerPdfModule = requireOptionalNativeModule<
  NativeOcrModule & {
    logS14Capture?: (message: string) => void
    capabilities: () => {
      nativeLayout: boolean
      thumbnails: boolean
      textGeometry: boolean
      pageImage: boolean
    }
  }
>('ReaderPdf')
export const readerOcrModule =
  requireOptionalNativeModule<NativeOcrModule>('ReaderOcr')
export type ReaderPdfViewProps = ViewProps & {
  command: PdfCommand | null
  configuration: typeof nativeSelectionConfiguration
  onPdfEvent: (event: { nativeEvent: PdfEvent }) => void
}
export const ReaderPdfView = readerPdfModule
  ? (requireNativeView('ReaderPdf') as ComponentType<ReaderPdfViewProps>)
  : null
