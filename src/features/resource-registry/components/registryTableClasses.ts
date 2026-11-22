import { classNames } from '@/common/components/classNames'
import styles from './ResourceRegistryPanel.module.css'

export const tableClass = styles['resource-registry__table']
export const tableRowClass = styles['resource-registry__table-row']
export const tableHeaderClass = classNames(
  tableRowClass,
  styles['resource-registry__table-row--header'],
)
export const buttonClass = styles['resource-registry__btn']
export const primaryButtonClass = classNames(buttonClass, styles['resource-registry__btn--primary'])
export const dangerButtonClass = classNames(buttonClass, styles['resource-registry__btn--danger'])
