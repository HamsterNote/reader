import { Button } from '@hamster-note/components'

type EdgeCropActionsProps = {
  readonly canHidePage: boolean
  readonly onApplyPage: () => void
  readonly onApplyAll: () => void
  readonly onHidePage: () => void
}

export function EdgeCropActions(props: EdgeCropActionsProps) {
  return (
    <div
      className='hamster-reader__edge-crop-actions'
      data-edge-crop-action='true'
    >
      <Button
        type='button'
        size='large'
        variant='primary'
        data-testid='edge-crop-apply-page'
        onClick={props.onApplyPage}
      >
        应用到当前页
      </Button>
      <Button
        type='button'
        size='large'
        data-testid='edge-crop-apply-all'
        onClick={props.onApplyAll}
      >
        应用到全部
      </Button>
      <Button
        type='button'
        size='large'
        variant='danger'
        data-testid='edge-crop-hide-page'
        disabled={!props.canHidePage}
        onClick={props.onHidePage}
      >
        隐藏当前页
      </Button>
    </div>
  )
}
